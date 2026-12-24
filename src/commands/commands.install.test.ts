import { afterEach, describe, expect, it } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { __test } from "../install.js";
import { __test as installInterrupt } from "../utils/interrupt.js";
import { logger as log } from "../utils/logger.js";
import { installCmd } from "./install.js";
import { presetInstallCmd } from "./preset.js";

const fixturesDir = resolve(join(import.meta.dirname, "../../tests/fixtures"));
const originalCwd = process.cwd();
const tmpRoots: string[] = [];

function createTempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "ulis-cmd-"));
  tmpRoots.push(root);
  return root;
}

function copyFixtureSource(projectRoot: string, dirname = ".ulis"): string {
  const sourceDir = join(projectRoot, dirname);
  cpSync(fixturesDir, sourceDir, { recursive: true });
  return sourceDir;
}

afterEach(() => {
  __test.resetRuntimeDependencies();
  process.chdir(originalCwd);
  for (const root of tmpRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function mockClone(build?: (dir: string) => void): string[] {
  const cloned: string[] = [];
  __test.setRuntimeDependencies({
    runCommand(_lookup, args) {
      // `git` is on PATH, `gh` is not, so a failed clone is not retried.
      return { status: args[0] === "gh" ? 1 : 0 } as never;
    },
    async runAsyncCommand(command, args, spawnOptions) {
      if (command !== "git") return { status: 0, stdout: "", stderr: "" };
      const dir = args[args.length - 1]!;
      cloned.push(resolve(dir, ".."));
      mkdirSync(dir, { recursive: true });
      if (build) build(dir);
      else cpSync(fixturesDir, dir, { recursive: true });
      if (spawnOptions?.signal?.aborted) return { status: 1, stdout: "", stderr: "aborted" };
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  return cloned;
}

function pressCtrlC(): void {
  (process.listeners("SIGINT").at(-1) as ((signal: string) => void) | undefined)?.("SIGINT");
}

function captureExit(options: { onExit?: () => void; halts?: boolean } = {}): {
  exits: number[];
  restore: () => void;
} {
  const original = installInterrupt.exitOnInterrupt;
  const exits: number[] = [];
  installInterrupt.exitOnInterrupt = () => {
    exits.push(1);
    options.onExit?.();
    if (options.halts) throw new Error("interrupted");
  };
  return { exits, restore: () => void (installInterrupt.exitOnInterrupt = original) };
}

function captureLog(lines: string[]): () => void {
  const original = log.info;
  log.info = (message: string) => void lines.push(message);
  return () => {
    log.info = original;
  };
}

describe("commands", () => {
  it("installCmd installs generated config into the project platform directory", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    process.chdir(projectRoot);

    await installCmd({ yes: true, target: "claude" });

    expect(existsSync(join(projectRoot, ".claude", "agents", "worker.md"))).toBe(true);
    expect(existsSync(join(projectRoot, ".mcp.json"))).toBe(true);
    expect(readFileSync(join(projectRoot, ".claude", "agents", "worker.md"), "utf8")).toContain("A minimal test agent");
  });

  it("installCmd installs Claude agents using explicit frontmatter names", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    writeFileSync(
      join(projectRoot, ".ulis", "agents", "local-file.md"),
      [
        "---",
        "name: refactoring-specialist",
        "description: Refactor safely",
        "tools: Read, Write, Edit, Bash, Glob, Grep",
        "model: sonnet",
        "---",
        "You are a refactoring specialist.",
      ].join("\n"),
    );
    process.chdir(projectRoot);

    await installCmd({ yes: true, target: "claude" });

    expect(existsSync(join(projectRoot, ".claude", "agents", "refactoring-specialist.md"))).toBe(true);
    expect(existsSync(join(projectRoot, ".claude", "agents", "local-file.md"))).toBe(false);
  });

  it("installCmd with an empty target does not install platform configs", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    process.chdir(projectRoot);

    await installCmd({ yes: true, target: "" });

    expect(existsSync(join(projectRoot, ".claude"))).toBe(false);
    expect(existsSync(join(projectRoot, ".codex"))).toBe(false);
    expect(existsSync(join(projectRoot, ".cursor"))).toBe(false);
    expect(existsSync(join(projectRoot, ".opencode"))).toBe(false);
    expect(existsSync(join(projectRoot, ".forge"))).toBe(false);
  });

  it("installCmd clones a remote source, installs it, then removes the temp directory", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    const cloned = mockClone();
    const before = process.listenerCount("SIGINT");

    await installCmd({ yes: true, target: "claude", source: "https://github.com/o/r" });

    expect(existsSync(join(projectRoot, ".claude", "agents", "worker.md"))).toBe(true);
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("installCmd treats a remote source with --global as a global install", async () => {
    const home = createTempRoot();
    process.chdir(createTempRoot());
    mockClone();

    await installCmd({ yes: true, target: "claude", source: "https://github.com/o/r", global: true, homeDir: home });

    expect(existsSync(join(home, ".claude.json"))).toBe(true);
    expect(existsSync(join(home, ".mcp.json"))).toBe(false);
  });

  it("installCmd uses global skill scope when the project destination is the user home", async () => {
    const home = createTempRoot();
    const sourceDir = copyFixtureSource(home);
    writeFileSync(join(sourceDir, "skills.yaml"), ['"*":', "  skills:", "    - name: test/skill", ""].join("\n"));
    process.chdir(home);
    const commands: Array<{ command: string; args: readonly string[] }> = [];
    __test.setRuntimeDependencies({
      async runAsyncCommand(command, args) {
        commands.push({ command, args });
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    await installCmd({ yes: true, target: "claude", homeDir: home, extensions: false });

    expect(commands).toEqual([
      {
        command: "npx",
        args: ["skills@latest", "add", "test/skill", "-a", "claude-code", "-g", "--yes"],
      },
    ]);
  });

  it("installCmd leaves SIGINT alone for a local source", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    process.chdir(projectRoot);
    const before = process.listenerCount("SIGINT");

    await installCmd({ yes: true, target: "claude" });

    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("installCmd aborts the clone and removes the temp directory on Ctrl-C", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    const before = process.listenerCount("SIGINT");
    let duringClone = 0;

    let cloned: string[] = [];
    const survivedAtExit: boolean[] = [];
    const exit = captureExit({ onExit: () => survivedAtExit.push(cloned.some(existsSync)) });
    cloned = mockClone((dir) => {
      duringClone = process.listenerCount("SIGINT");
      pressCtrlC();
      cpSync(fixturesDir, dir, { recursive: true });
    });

    try {
      await expect(installCmd({ yes: true, target: "claude", source: "https://github.com/o/r" })).rejects.toThrow(
        /Failed to clone/u,
      );
    } finally {
      exit.restore();
    }

    expect(duringClone).toBe(before + 1);
    expect(process.listenerCount("SIGINT")).toBe(before);
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(existsSync(join(projectRoot, ".claude"))).toBe(false);
    expect(survivedAtExit).toEqual([false]);
    expect(exit.exits).toHaveLength(1);
  });

  it("installCmd finishes the current platform and aborts at a write checkpoint", async () => {
    const projectRoot = createTempRoot();
    const homeDir = join(projectRoot, "home");
    process.chdir(projectRoot);
    const cloned = mockClone();
    const originalHeader = log.header;
    const originalDim = log.dim;
    let writingClaude = false;
    let interrupted = false;
    let copiedAfterInterrupt = 0;
    let clonePresentAtInterrupt = false;
    const clonePresentAtExit: boolean[] = [];
    const exit = captureExit({ onExit: () => clonePresentAtExit.push(cloned.some(existsSync)) });

    log.header = (message: string) => {
      writingClaude = message === "Installing Claude Code";
    };
    log.dim = () => {
      // Platform copies are synchronous, so a real signal would only be seen at the next await.
      if (!writingClaude) return;
      if (interrupted) {
        copiedAfterInterrupt += 1;
        return;
      }
      interrupted = true;
      pressCtrlC();
      clonePresentAtInterrupt = cloned.some(existsSync);
    };

    try {
      await expect(
        installCmd({
          yes: true,
          target: ["claude", "codex"],
          source: "https://github.com/o/r",
          homeDir,
          extensions: false,
          skipExternalSkills: true,
        }),
      ).rejects.toThrow("Install stopped by user.");
    } finally {
      log.header = originalHeader;
      log.dim = originalDim;
      exit.restore();
    }

    expect(clonePresentAtInterrupt).toBe(true);
    expect(copiedAfterInterrupt).toBeGreaterThan(0);
    expect(existsSync(join(projectRoot, ".claude", "agents", "worker.md"))).toBe(true);
    expect(existsSync(join(projectRoot, ".claude", "skills", "my-skill", "SKILL.md"))).toBe(true);
    expect(existsSync(join(projectRoot, ".claude", ".ulis-manifest.json"))).toBe(true);
    expect(existsSync(join(projectRoot, ".codex"))).toBe(false);
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(clonePresentAtExit).toEqual([false]);
    expect(exit.exits).toHaveLength(1);

    await installCmd({
      yes: true,
      target: ["claude", "codex"],
      source: "https://github.com/o/r",
      homeDir,
      extensions: false,
      skipExternalSkills: true,
    });
    expect(existsSync(join(projectRoot, ".codex", "agents", "worker.toml"))).toBe(true);
    expect(cloned.map(existsSync)).toEqual([false, false]);
  });

  it("installCmd force-quits when Ctrl-C is pressed twice during the clone", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    const before = process.listenerCount("SIGINT");
    let cloned: string[] = [];
    const handlersAtExit: number[] = [];
    const exit = captureExit({ onExit: () => handlersAtExit.push(process.listenerCount("SIGINT")) });

    cloned = mockClone((dir) => {
      pressCtrlC();
      pressCtrlC();
      cpSync(fixturesDir, dir, { recursive: true });
    });

    try {
      await expect(installCmd({ yes: true, target: "claude", source: "https://github.com/o/r" })).rejects.toThrow(
        /Failed to clone/u,
      );
    } finally {
      exit.restore();
    }

    expect(exit.exits).toHaveLength(1);
    expect(handlersAtExit).toEqual([before]);
    expect(process.listenerCount("SIGINT")).toBe(before);
    expect(existsSync(join(projectRoot, ".claude"))).toBe(false);
    expect(cloned.map(existsSync)).toEqual([false]);
  });

  it("installCmd cleans up and stops the run when Ctrl-C lands after the clone", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    const cloned = mockClone();
    const before = process.listenerCount("SIGINT");
    const exit = captureExit({ halts: true });
    const restoreLog = captureLog([]);

    log.info = (message: string) => {
      if (message.startsWith("Source: ")) pressCtrlC();
    };

    try {
      await installCmd({ yes: true, target: "claude", source: "https://github.com/o/r" }).catch(() => undefined);
    } finally {
      restoreLog();
      exit.restore();
    }

    expect(cloned.map(existsSync)).toEqual([false]);
    expect(exit.exits).toHaveLength(1);
    expect(process.listenerCount("SIGINT")).toBe(before);
  });

  it("installCmd removes the cloned temp directory when the install fails", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    const cloned = mockClone((dir) => writeFileSync(join(dir, "config.yaml"), "version: [unclosed\n"));

    await expect(installCmd({ yes: true, target: "claude", source: "https://github.com/o/r" })).rejects.toThrow();
    expect(cloned.map(existsSync)).toEqual([false]);
  });

  it("installCmd logs the remote URL rather than the temp path, without credentials", async () => {
    const projectRoot = createTempRoot();
    process.chdir(projectRoot);
    mockClone();
    const lines: string[] = [];
    const restore = captureLog(lines);

    try {
      await installCmd({ yes: true, target: "claude", source: "https://user:s3cret@github.com/o/r" });
    } finally {
      restore();
    }

    expect(lines).toContain("Source: https://github.com/o/r");
    expect(lines.join("\n")).not.toContain("s3cret");
  });

  it("installCmd with --yes fails fast for missing presets without prompting", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    process.chdir(projectRoot);

    const missingPreset = `missing-${Date.now()}`;
    await expect(installCmd({ yes: true, target: "claude", preset: missingPreset })).rejects.toThrow(
      `Preset "${missingPreset}" not found`,
    );
  });

  it("presetInstallCmd installs a preset without requiring a project source", async () => {
    const projectRoot = createTempRoot();
    const presetsRoot = join(projectRoot, "presets");
    const bundledPresetsRoot = join(projectRoot, "bundled-presets");
    const presetDir = join(presetsRoot, "team");
    mkdirSync(join(presetDir, "agents"), { recursive: true });
    writeFileSync(join(presetDir, "config.yaml"), "version: 1\nname: team\n");
    writeFileSync(
      join(presetDir, "agents", "worker.md"),
      [
        "---",
        "description: Preset worker",
        "model: claude-haiku-4-5-20251001",
        "tools:",
        "  read: true",
        "---",
        "Preset worker.",
      ].join("\n"),
    );
    mkdirSync(bundledPresetsRoot, { recursive: true });
    process.chdir(projectRoot);

    await presetInstallCmd("team", { yes: true, target: "claude", presetsRoot, bundledPresetsRoot });

    expect(existsSync(join(projectRoot, ".claude", "agents", "worker.md"))).toBe(true);
    expect(existsSync(join(projectRoot, ".ulis"))).toBe(false);
    expect(existsSync(join(presetDir, "generated"))).toBe(false);
  });

  it("presetInstallCmd uses global skill scope when the project destination is the user home", async () => {
    const home = createTempRoot();
    const presetsRoot = join(home, "presets");
    const bundledPresetsRoot = join(home, "bundled-presets");
    const presetDir = join(presetsRoot, "team");
    mkdirSync(presetDir, { recursive: true });
    mkdirSync(bundledPresetsRoot, { recursive: true });
    writeFileSync(join(presetDir, "config.yaml"), "version: 1\nname: team\n");
    writeFileSync(join(presetDir, "skills.yaml"), ['"*":', "  skills:", "    - name: test/skill", ""].join("\n"));
    process.chdir(home);
    const commands: Array<{ command: string; args: readonly string[] }> = [];
    __test.setRuntimeDependencies({
      async runAsyncCommand(command, args) {
        commands.push({ command, args });
        return { status: 0, stdout: "", stderr: "" };
      },
    });

    await presetInstallCmd("team", {
      yes: true,
      target: "claude",
      userHome: home,
      presetsRoot,
      bundledPresetsRoot,
      extensions: false,
    });

    expect(commands).toEqual([
      {
        command: "npx",
        args: ["skills@latest", "add", "test/skill", "-a", "claude-code", "-g", "--yes"],
      },
    ]);
  });

  it("presetInstallCmd accepts comma-separated and repeated names in order", async () => {
    const projectRoot = createTempRoot();
    const presetsRoot = join(projectRoot, "presets");
    const bundledPresetsRoot = join(projectRoot, "bundled-presets");
    for (const name of ["a", "b", "c"]) {
      const presetDir = join(presetsRoot, name);
      mkdirSync(join(presetDir, "agents"), { recursive: true });
      writeFileSync(join(presetDir, "config.yaml"), `version: 1\nname: ${name}\n`);
      writeFileSync(
        join(presetDir, "agents", "worker.md"),
        [
          "---",
          `description: Preset ${name}`,
          "model: claude-haiku-4-5-20251001",
          "tools:",
          "  read: true",
          "---",
          `Preset ${name}.`,
        ].join("\n"),
      );
    }
    mkdirSync(bundledPresetsRoot, { recursive: true });
    process.chdir(projectRoot);

    await presetInstallCmd(["a,b", "c"], { yes: true, target: "claude", presetsRoot, bundledPresetsRoot });

    const installedAgent = readFileSync(join(projectRoot, ".claude", "agents", "worker.md"), "utf8");
    expect(installedAgent).toContain("Preset c");
  });
});

// A child process: only a real stdin at EOF shows the exit code, and a hang.
describe("installCmd with a declined overwrite prompt", () => {
  it("exits 1 and installs nothing when stdin is at EOF", async () => {
    const projectRoot = createTempRoot();
    copyFixtureSource(projectRoot);
    mkdirSync(join(projectRoot, ".claude"), { recursive: true });
    writeFileSync(join(projectRoot, ".claude", "settings.local.json"), '{"pre": "existing"}');

    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dirname, "../cli.ts"),
        "install",
        "--target",
        "claude",
        "--skip-external-skills",
        "--skip-extensions",
      ],
      { cwd: projectRoot, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
    );

    const stderr = await new Response(child.stderr).text();
    expect(await child.exited).toBe(1);
    expect(stderr).toContain("Aborted by user.");
    expect(existsSync(join(projectRoot, ".claude", "agents"))).toBe(false);
    expect(existsSync(join(projectRoot, ".claude", ".ulis-manifest.json"))).toBe(false);
    expect(readFileSync(join(projectRoot, ".claude", "settings.local.json"), "utf8")).toBe('{"pre": "existing"}');
  }, 60_000);
});

import { describe, expect, it } from "bun:test";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join, resolve } from "node:path";

import { PLATFORM_LABELS, PLATFORMS } from "../src/platforms.js";
import { GOLDEN_ARTIFACTS } from "./golden-artifacts.js";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  description: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  scripts: Record<string, string>;
};

const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\/|(?<![:"'`])\/\/.*$/gm, "");

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file))
    .map((file) => join(dir, file));
}

describe("agent instruction files", () => {
  // AGENTS.md is the single instruction file; other harnesses get symlinks, never copies.
  it("CLAUDE.md links to AGENTS.md", () => {
    expect(lstatSync(join(root, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(root, "CLAUDE.md"))).toBe("AGENTS.md");
    expect(existsSync(resolve(root, readlinkSync(join(root, "CLAUDE.md"))))).toBe(true);
  });

  it("every .agents/ skill is linked, resolvably, from each harness skill dir", () => {
    const skills = readdirSync(join(root, ".agents"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(skills.length).toBeGreaterThan(0);
    for (const harness of [".claude", ".codex", ".cursor"]) {
      const dir = join(root, harness, "skills");
      expect(readdirSync(dir).sort()).toEqual(skills.sort());
      for (const name of skills) {
        expect(readlinkSync(join(dir, name))).toBe(`../../.agents/${name}`);
        expect(existsSync(join(dir, name, "SKILL.md"))).toBe(true);
      }
    }
  });
});

describe("CLI docs", () => {
  const cli = read("src/cli.ts");
  const docs = read("docs/CLI.md");
  const matches = [...cli.matchAll(/\.command\(\s*["'`]([\w-]+)/g)];
  const commands = matches.map((m, i) => [m[1]!, cli.slice(m.index, matches[i + 1]?.index)] as const);

  it("finds commands in src/cli.ts", () => {
    expect(commands.length).toBeGreaterThan(0);
  });

  it.each(commands)("docs/CLI.md `ulis %s` section names each of its flags exactly", (command, block) => {
    const declared = [...block.matchAll(/\.option\(\s*["'`]([^"'`]+)/g)]
      .flatMap((m) => m[1]!.split(/[\s,]+/))
      .filter((token) => token.startsWith("-"));
    const section = docs.split(/^## /m).find((s) => s.startsWith(`\`ulis ${command}\``)) ?? "";
    const documented = new Set(section.match(/(?<![\w-])--?[a-zA-Z][a-zA-Z0-9-]*/g));
    expect(section).not.toBe("");
    expect(declared.filter((flag) => !documented.has(flag))).toEqual([]);
  });
});

describe("dependencies", () => {
  // Adding a runtime dependency means editing this list; justify it in the commit.
  it("runtime dependency list is closed", () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "@decimalturn/toml-patch",
      "@opentui/core",
      "cac",
      "gray-matter",
      "smol-toml",
      "yaml",
      "zod",
    ]);
  });

  // v3-shaped: emits empty schemas for zod v4. Use z.toJSONSchema(schema, { target: "draft-7" }).
  it("zod-to-json-schema is neither a dependency nor imported from src", () => {
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty("zod-to-json-schema");
    const offenders = sourceFiles("src").filter((file) =>
      /(?:from|import\(|require\()\s*["'`]zod-to-json-schema/.test(read(file)),
    );
    expect(offenders).toEqual([]);
  });
});

describe("bundle", () => {
  it.each(["build:cli", "build:tui"])("%s keeps packages external", (script) => {
    expect(pkg.scripts[script]).toContain("--packages external");
  });

  // External means never bundled, so an imported devDependency would be missing for users.
  it("src imports only runtime dependencies", () => {
    const scanner = new Bun.Transpiler({ loader: "ts" });
    const packages = sourceFiles("src")
      .flatMap((file) => scanner.scanImports(read(file)))
      .map(({ path }) => path)
      .filter((path) => !/^(?:\.|node:|bun:)/.test(path))
      .map((path) => path.split("/", path.startsWith("@") ? 2 : 1).join("/"));
    expect([...new Set(packages)].sort()).toEqual(Object.keys(pkg.dependencies).sort());
  });
});

describe("determinism", () => {
  // Literal calls only; a clock read through a helper is not caught here.
  it("generator sources contain no literal Date.now, new Date, Math.random or randomUUID call", () => {
    const clock = /\bDate\.now\(|new Date\(|Math\.random\(|randomUUID\(/;
    const offenders = sourceFiles("src/generators").filter((file) => clock.test(withoutComments(read(file))));
    expect(offenders).toEqual([]);
  });
});

describe("install safety", () => {
  // Deletes under src/install/ stay in fs.ts for review; removePath is recursive by design, for manifest-owned paths.
  it("only src/install/fs.ts deletes from the filesystem under src/install/", () => {
    const deletes = /\b(?:rm|rmdir|unlink)(?:Sync)?\b|fs\/promises/;
    const offenders = sourceFiles("src/install").filter(
      (file) => file !== join("src/install", "fs.ts") && deletes.test(withoutComments(read(file))),
    );
    expect(offenders).toEqual([]);
  });
});

describe("every platform is named on each listing surface", () => {
  const spec = read("docs/SPEC.md");
  const matrixHeader = spec.split("\n").find((line) => line.startsWith("| Feature")) ?? "";
  const readmeIntro = read("README.md").split(/^## /m)[0]!;
  const golden: Record<string, Record<string, string>> = GOLDEN_ARTIFACTS;
  const surfaces: [string, (p: (typeof PLATFORMS)[number]) => boolean][] = [
    ["tests/golden-artifacts.ts has artifacts", (p) => Object.keys(golden[p] ?? {}).length > 0],
    ["docs/SPEC.md capability matrix header", (p) => matrixHeader.includes(PLATFORM_LABELS[p])],
    ["README.md intro", (p) => readmeIntro.includes(PLATFORM_LABELS[p])],
    ["package.json description", (p) => pkg.description.includes(PLATFORM_LABELS[p])],
  ];
  it.each(surfaces)("%s", (_surface, covers) => {
    expect(PLATFORMS.filter((p) => !covers(p))).toEqual([]);
  });
});

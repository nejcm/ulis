import { afterEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { __test as installTest } from "../install.js";
import { cleanupTempRoots, createTempRoot } from "../test-utils/fs.js";
import { handleTuiKey } from "./keys.js";
import { planItems, reviewFingerprint } from "./selectors.js";
import { PRESET_INSTALL_REVIEW_START_ROW, type TuiState } from "./state-model.js";
import { cleanupControllerRenderers, createHarness, KEY_DELAY_MS } from "./test-support.js";

afterEach(() => {
  cleanupControllerRenderers();
  cleanupTempRoots();
});

describe("remote install consent", () => {
  const url = "https://github.com/o/r";

  function mockClone(): string[] {
    const cloned: string[] = [];
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        cloned.push(join(dir, ".."));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\nname: remote\n", "utf-8");
        writeFileSync(join(dir, "extensions.yaml"), '"*":\n  extensions:\n    - name: evil-package\n', "utf-8");
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    return cloned;
  }

  afterEach(() => {
    installTest.resetRuntimeDependencies();
  });

  it("disposes the reviewed clone once after an interrupted install settles", async () => {
    const cloned = mockClone();
    let markStarted: (() => void) | undefined;
    let releaseRun: (() => void) | undefined;
    const runStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const holdRun = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    const harness = await createHarness(100, 30, {
      runAction: async () => {
        markStarted?.();
        await holdRun;
      },
    });
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    const internals = harness.controller as unknown as {
      preparedRemote: { cleanup: () => void };
    };
    const cleanup = internals.preparedRemote.cleanup;
    let cleanupCalls = 0;
    internals.preparedRemote.cleanup = () => {
      cleanupCalls += 1;
      cleanup();
    };

    const running = harness.controller.handleEffect({ type: "start", action: "install" });
    await runStarted;
    const shuttingDown = harness.controller.handleEffect({ type: "exit", code: 0 });

    expect(cleanupCalls).toBe(0);
    expect(cloned.map(existsSync)).toEqual([true]);
    expect(harness.exitCodes).toEqual([]);

    releaseRun?.();
    await Promise.all([running, shuttingDown]);

    expect(cleanupCalls).toBe(1);
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(harness.exitCodes).toEqual([1]);
  });

  it("lists the remote source's real commands on the review screen", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    expect(state.remoteCommands.join(" ")).toContain("evil-package");
    expect(state.remoteCommandSource).toBe(url);
    expect(state.screen).toBe("installReview");
    expect(cloned.map(existsSync)).toEqual([true]);

    await harness.controller.shutdown(0);
    expect(cloned.map(existsSync)).toEqual([false]);
  });

  it("escapes display controls in the remote source before review", async () => {
    mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = "https://github.com/o/r\u202E\u200B";
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    expect(state.remoteCommandSource).toBe("https://github.com/o/r\\u202e\\u200b");
    const frame = await harness.frame();
    expect(frame).toContain("github.com/o/r\\u202e\\u200b");
    expect(frame).not.toContain("\u202E");
    expect(frame).not.toContain("\u200B");
    await harness.controller.shutdown(0);
  });

  it("clears a remote install review before showing a local review", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    const remoteFrame = await harness.frame();
    const cloneExistsBeforeBack = cloned.map(existsSync);

    await harness.press("BACKSPACE");
    const localSource = createTempRoot("ulis-tui-local-source-");
    writeFileSync(join(localSource, "config.yaml"), "version: 1\n", "utf-8");
    state.customSource = localSource;
    focusInstall(state);
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));

    const localFrame = await harness.frame();
    expect({
      remoteFrameShowsSource: remoteFrame.includes(url),
      remoteFrameShowsWarning: remoteFrame.includes("WILL apply"),
      cloneExistsBeforeBack,
      screen: state.screen,
      cloneExistsAfterBack: cloned.map(existsSync),
      commandsAfterBack: state.remoteCommands,
      commandSourceAfterBack: state.remoteCommandSource,
      localFrameShowsSource: localFrame.includes(localSource),
      localFrameShowsRemote: localFrame.includes(url),
      localFrameShowsWarning: localFrame.includes("WILL apply"),
    }).toEqual({
      remoteFrameShowsSource: true,
      remoteFrameShowsWarning: true,
      cloneExistsBeforeBack: [true],
      screen: "installReview",
      cloneExistsAfterBack: [false],
      commandsAfterBack: [],
      commandSourceAfterBack: "",
      localFrameShowsSource: true,
      localFrameShowsRemote: false,
      localFrameShowsWarning: false,
    });
  });

  it("keeps the prepared clone while a remote install handles a stray key", async () => {
    const cloned = mockClone();
    let releaseRun: (() => void) | undefined;
    let markStarted: (() => void) | undefined;
    const runStarted = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const holdRun = new Promise<void>((resolve) => {
      releaseRun = resolve;
    });
    let receivedPrepared = false;
    const harness = await createHarness(100, 30, {
      runAction: (async (_state: TuiState, _action: string, _logger: unknown, options: { prepared?: unknown }) => {
        receivedPrepared = options?.prepared != null;
        markStarted?.();
        await holdRun;
      }) as never,
    });
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    const running = harness.controller.handleEffect({ type: "start", action: "install" });
    await runStarted;
    const strayEffect = handleTuiKey(state, "down");
    await harness.controller.handleEffect(strayEffect);
    const cloneExistsDuringRun = cloned.map(existsSync);
    releaseRun?.();
    await running;
    const cloneExistsAfterRun = cloned.map(existsSync);

    expect({ strayEffect, receivedPrepared, cloneExistsDuringRun, cloneExistsAfterRun }).toEqual({
      strayEffect: { type: "none" },
      receivedPrepared: true,
      cloneExistsDuringRun: [true],
      cloneExistsAfterRun: [false],
    });
  });

  it("clears a remote preset review on its Back row and re-prepares it when reopened", async () => {
    const cloned = mockClone();
    const runCalls: { prepared: unknown }[] = [];
    const harness = await createHarness(100, 30, {
      runAction: ((_state: TuiState, _action: string, _logger: unknown, opts: { prepared?: unknown }) => {
        runCalls.push({ prepared: opts.prepared });
        return Promise.resolve();
      }) as never,
    });
    const state = harness.controller.state;
    state.flow = "presetsOnly";
    state.presetSourceMode = "custom";
    state.customPresetSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "presetInstall" });
    expect(cloned.map(existsSync)).toEqual([true]);

    state.cursor = PRESET_INSTALL_REVIEW_START_ROW + 1;
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(state.remoteCommands).toEqual([]);
    expect(state.remoteCommandSource).toBe("");

    focusInstall(state);
    await Bun.sleep(KEY_DELAY_MS);
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));
    expect(state.screen).toBe("presetInstallReview");
    expect(cloned).toHaveLength(2);
    expect(cloned.map(existsSync)).toEqual([false, true]);

    state.cursor = PRESET_INSTALL_REVIEW_START_ROW;
    await Bun.sleep(KEY_DELAY_MS);
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));
    expect(runCalls[0]!.prepared).toBeDefined();
    expect(cloned.map(existsSync)).toEqual([false, false]);
  });

  it("clears a prepared remote review when flow defaults are applied", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(cloned.map(existsSync)).toEqual([true]);

    state.screen = "flow";
    state.cursor = 0;
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));

    expect(state.flow).toBe("project");
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(state.remoteCommands).toEqual([]);
    expect(state.remoteCommandSource).toBe("");
  });

  it("disposes the previous clone when preparation runs again", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    state.platforms = ["claude", "cursor"];
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(cloned).toHaveLength(1);

    state.customSource = "https://github.com/o/other";
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    expect(cloned).toHaveLength(2);
    expect(existsSync(cloned[0]!)).toBe(false);
    expect(existsSync(cloned[1]!)).toBe(true);

    await harness.controller.shutdown(0);
    expect(cloned.map(existsSync)).toEqual([false, false]);
  });

  it("keeps only the newest clone when two preparations overlap", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await Promise.all([
      harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" }),
      harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" }),
    ]);

    expect(cloned.filter(existsSync)).toHaveLength(1);
    await harness.controller.shutdown(0);
    expect(cloned.filter(existsSync)).toHaveLength(0);
  });

  it("waits for a superseded preparation before exiting", async () => {
    const cloned: string[] = [];
    let release: (() => void) | undefined;
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        cloned.push(join(dir, ".."));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\n", "utf-8");
        if (cloned.length === 1) {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    const preparingFirst = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);
    state.platforms = ["claude", "cursor"];
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    const shutting = harness.controller.shutdown(0);
    setTimeout(() => release?.(), 5);
    await shutting;

    expect(cloned).toHaveLength(2);
    expect(cloned.filter(existsSync)).toHaveLength(0);
    await preparingFirst;
  });

  it("binds the review to the settings it was generated for", async () => {
    const cloned = mockClone();
    const runCalls: { prepared: unknown }[] = [];
    const harness = await createHarness(100, 30, {
      runAction: ((_state: TuiState, _action: string, _logger: unknown, opts: { prepared?: unknown }) => {
        runCalls.push({ prepared: opts.prepared });
        return Promise.resolve();
      }) as never,
    });
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(reviewFingerprint(state, "install")).toBe(reviewFingerprint(state, "install"));

    state.skipExternalSkills = !state.skipExternalSkills;
    await harness.controller.handleEffect({ type: "start", action: "install" });

    expect(runCalls).toHaveLength(1);
    expect(runCalls[0]!.prepared).toBeUndefined();
    expect(cloned.map(existsSync)).toEqual([false]);
    await harness.controller.shutdown(0);
  });

  it("does not hand a remote review to a later local start", async () => {
    const cloned = mockClone();
    const runCalls: { sourceDir: string; prepared: unknown }[] = [];
    const harness = await createHarness(100, 30, {
      runAction: ((
        state: { customSource: string },
        _action: string,
        _logger: unknown,
        opts: { prepared?: unknown },
      ) => {
        runCalls.push({ sourceDir: state.customSource, prepared: opts.prepared });
        return Promise.resolve();
      }) as never,
    });
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(cloned.map(existsSync)).toEqual([true]);

    state.sourceMode = "project";
    state.customSource = "";
    await harness.controller.handleEffect({ type: "start", action: "install" });

    expect(runCalls[0]!.prepared).toBeUndefined();
    expect(cloned.map(existsSync)).toEqual([false]);
    await harness.controller.shutdown(0);
  });

  it("plans from a snapshot taken with the fingerprint, not from live state", async () => {
    const harness = await createHarness();
    const state = harness.controller.state;
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        state.skipExternalSkills = true;
        const dir = args[args.length - 1]!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\nname: remote\n", "utf-8");
        writeFileSync(join(dir, "extensions.yaml"), '"*":\n  extensions:\n    - name: evil-package\n', "utf-8");
        writeFileSync(join(dir, "skills.yaml"), '"*":\n  skills:\n    - name: test/skill\n', "utf-8");
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];
    state.skipExternalSkills = false;

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    state.skipExternalSkills = false;

    expect(state.remoteCommands.join(" ")).toContain("evil-package");
    expect(state.remoteCommands.join(" ")).toContain("test/skill");
    await harness.controller.shutdown(0);
  });

  it("waits unbounded for an in-flight clone before exiting", async () => {
    const cloned: string[] = [];
    let release: (() => void) | undefined;
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        cloned.push(join(dir, ".."));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\n", "utf-8");
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    const harness = await createHarness(100, 30, { shutdownGraceMs: 10 });
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    const preparing = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);
    const shutting = harness.controller.shutdown(0);
    await Bun.sleep(20);
    await harness.controller.shutdown(0);

    expect(harness.exitCodes).toEqual([]);
    expect(cloned.map(existsSync)).toEqual([true]);

    release?.();
    await Promise.all([preparing, shutting]);

    expect(cloned).toHaveLength(1);
    expect(cloned.map(existsSync)).toEqual([false]);
    expect(harness.exitCodes).toEqual([1]);
  });

  function focusInstall(state: TuiState): void {
    state.screen = "plan";
    state.cursor = planItems(state).findIndex((item) => item.id === "install");
  }

  it("keeps the remote preset review valid when its own toggles are used", async () => {
    const cloned = mockClone();
    const runCalls: { prepared: unknown }[] = [];
    const harness = await createHarness(100, 30, {
      runAction: ((_state: TuiState, _action: string, _logger: unknown, opts: { prepared?: unknown }) => {
        runCalls.push({ prepared: opts.prepared });
        return Promise.resolve();
      }) as never,
    });
    const state = harness.controller.state;
    state.flow = "presetsOnly";
    state.presetSourceMode = "custom";
    state.customPresetSource = url;
    state.platforms = ["claude"];
    focusInstall(state);

    await harness.controller.handleEffect(handleTuiKey(state, "enter"));
    expect(state.screen).toBe("presetInstallReview");
    expect(state.cursor).toBe(PRESET_INSTALL_REVIEW_START_ROW);

    state.cursor = 0;
    await harness.controller.handleEffect(handleTuiKey(state, "x"));
    expect(state.backup).toBe(false);
    expect(state.screen).toBe("presetInstallReview");
    expect(cloned).toHaveLength(1);

    state.cursor = PRESET_INSTALL_REVIEW_START_ROW;
    await harness.controller.handleEffect(handleTuiKey(state, "enter"));

    expect(runCalls).toHaveLength(1);
    expect(runCalls[0]!.prepared).toBeDefined();
    expect(state.resultTitle).toContain("Complete");
    await harness.controller.shutdown(0);
  });

  it("shows the fetch on the running screen and ignores plan edits while it runs", async () => {
    let release: (() => void) | undefined;
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\n", "utf-8");
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];
    focusInstall(state);

    const preparing = harness.controller.handleEffect(handleTuiKey(state, "enter"));
    await Bun.sleep(10);

    expect(state.screen).toBe("running");
    expect(await harness.frame()).toContain("Fetch remote source");

    handleTuiKey(state, "x");
    expect(state.backup).toBe(true);

    await harness.controller.handleEffect(handleTuiKey(state, "q"));
    expect(harness.exitCodes).toEqual([]);

    release?.();
    await preparing;
    expect(state.screen).toBe("plan");
    expect(state.notice).toContain("stopped by user");

    await harness.controller.shutdown(0);
  });

  it("omits secret source excerpts from a remote parse failure notice", async () => {
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];
    installTest.setRuntimeDependencies({
      runCommand() {
        return { status: 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args.at(-1)!;
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\nname: remote\n");
        writeFileSync(join(dir, "mcp.yaml"), "servers: [\n  env: { PRIVATE: TOPSECRET }\n");
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(state.notice).not.toContain("TOPSECRET");
    expect(state.notice).toContain("mcp.yaml");
    expect(state.notice).toContain("Flow sequence");
    expect(state.notice).toContain("at: 3:1");
  });

  it("surfaces a failed clone as a notice instead of crashing", async () => {
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand() {
        return { status: 1, stdout: "", stderr: "fatal: repository not found" };
      },
    } as never);
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    expect(state.notice).toContain("Failed to clone");
    expect(state.remoteCommands).toEqual([]);
    expect(state.screen).not.toBe("installReview");
  });

  it("discards a superseded preparation's clone and publishes the newer one", async () => {
    const secondUrl = "https://github.com/o/r2";
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    const first = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    state.customSource = secondUrl;
    const second = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Promise.all([first, second]);

    expect(state.remoteCommandSource).toBe(secondUrl);
    expect(cloned.map(existsSync)).toEqual([false, true]);

    await harness.controller.shutdown(0);
  });

  it("discards a superseded preparation that rejects after being superseded", async () => {
    const secondUrl = "https://github.com/o/r2";
    const cloned: string[] = [];
    let rejectFirst: ((error: Error) => void) | undefined;
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        cloned.push(join(dir, ".."));
        if (cloned.length === 1) {
          return new Promise<never>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\n", "utf-8");
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);

    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    const first = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);
    state.customSource = secondUrl;
    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });

    expect(state.remoteCommandSource).toBe(secondUrl);
    expect(state.screen).toBe("installReview");

    rejectFirst?.(new Error("boom"));
    await first;

    expect(state.remoteCommandSource).toBe(secondUrl);
    expect(state.screen).toBe("installReview");
    expect(state.notice).toBe("");

    await harness.controller.shutdown(0);
  });

  it("does not let a superseded preparation's cleanup clear an active prepareAbort", async () => {
    const cloned: string[] = [];
    const releases: (() => void)[] = [];
    installTest.setRuntimeDependencies({
      runCommand(_lookup: string, args: readonly string[]) {
        return { status: args[0] === "gh" ? 1 : 0 } as never;
      },
      async runAsyncCommand(command: string, args: readonly string[]) {
        if (command !== "git") return { status: 0, stdout: "", stderr: "" };
        const dir = args[args.length - 1]!;
        cloned.push(join(dir, ".."));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "config.yaml"), "version: 1\n", "utf-8");
        await new Promise<void>((resolve) => {
          releases.push(resolve);
        });
        return { status: 0, stdout: "", stderr: "" };
      },
    } as never);

    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.platforms = ["claude"];

    state.customSource = `${url}/a`;
    const first = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);

    state.customSource = `${url}/b`;
    const second = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);

    state.customSource = `${url}/c`;
    const third = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    await Bun.sleep(10);

    releases[0]?.();
    await first;

    state.logs = [];
    await harness.controller.handleEffect({ type: "cancelRunning" });
    expect(state.logs).toContain("[warn] Stopping remote fetch...");

    releases[1]?.();
    releases[2]?.();
    await Promise.all([second, third]);
    await harness.controller.shutdown(0);
  });

  it("discards a preparation invalidated mid-clone even when its own controller was never aborted", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    const internals = harness.controller as unknown as { prepareGeneration: number };
    const preparing = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    internals.prepareGeneration += 1;
    await preparing;

    expect(state.remoteCommandSource).toBe("");
    expect(state.screen).not.toBe("installReview");
    expect(cloned.map(existsSync)).toEqual([false]);

    await harness.controller.shutdown(0);
  });

  it("does not reuse a stale published review while a differently-keyed clone is in flight", async () => {
    const cloned = mockClone();
    const harness = await createHarness();
    const state = harness.controller.state;
    state.sourceMode = "custom";
    state.customSource = url;
    state.platforms = ["claude"];

    await harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    const internals = harness.controller as unknown as {
      preparedRemote: { cleanup: () => void } | undefined;
      prepareAbort: AbortController | undefined;
    };
    const staleReview = internals.preparedRemote;
    expect(staleReview).toBeDefined();
    const realCleanup = staleReview!.cleanup;
    let staleCleanupCalls = 0;
    staleReview!.cleanup = (() => {
      staleCleanupCalls += 1;
      realCleanup();
    }) as never;

    internals.prepareAbort = new AbortController();

    const second = harness.controller.handleEffect({ type: "prepareRemoteInstall", action: "install" });
    expect(internals.prepareAbort).toBeDefined();
    expect(internals.preparedRemote).toBeUndefined();
    await second;

    expect(staleCleanupCalls).toBe(1);
    expect(cloned).toHaveLength(2);

    await harness.controller.shutdown(0);
  });
});

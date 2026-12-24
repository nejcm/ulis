import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

import { analyzePresets, analyzeProject, type Logger } from "../build.js";
import { initCmd } from "../commands/init.js";
import { runInstall, runPresetInstall } from "../install.js";
import { redactUserinfo } from "../utils/redact.js";
import { resolvePresets, type ResolvedPreset } from "../utils/resolve-presets.js";
import { resolveSourceOrRemote } from "../utils/resolve-source.js";
import { ULIS_CLI_ENTRY_ENV } from "./launcher.js";
import { planSource, remotePresetRef, reviewFingerprint, selectedPresets } from "./selectors.js";
import { type PreparedRemoteInstall, type TuiAction, type TuiState } from "./state-model.js";

interface RuntimeDependencies {
  spawn: typeof spawn;
  createInterface: typeof createInterface;
  runPresetInstall: typeof runPresetInstall;
  runInstall: typeof runInstall;
}

export interface RunTuiActionOptions {
  readonly signal?: AbortSignal;
  readonly prepared?: PreparedRemoteInstall;
  readonly cwd?: string;
  readonly userHome?: string;
}

function requireReviewedRemote(
  state: TuiState,
  action: "install" | "presetInstall",
  options: RunTuiActionOptions,
): void {
  const prepared = options.prepared;
  if (!prepared) {
    throw new Error("A remote source must be confirmed on the review screen before installing.");
  }
  if (prepared.action !== action) {
    throw new Error("A remote review may only start the action it was generated for.");
  }
  if (prepared.fingerprint !== reviewFingerprint(state, action, options.cwd, options.userHome)) {
    throw new Error("Settings changed since the remote commands were reviewed. Review them again before installing.");
  }
}

const CHILD_CANCEL_GRACE_MS = 5_000;

const defaultRuntimeDependencies: RuntimeDependencies = { spawn, createInterface, runPresetInstall, runInstall };
let runtimeDependencies: RuntimeDependencies = { ...defaultRuntimeDependencies };

export async function runTuiAction(
  state: TuiState,
  action: Exclude<TuiAction, "init">,
  logger: Logger,
  options: RunTuiActionOptions = {},
): Promise<void> {
  const planned = planSource(state, options.cwd, options.userHome);
  const localPresets = selectedPresets(state);
  const remoteRef = remotePresetRef(state);

  if (action === "validate" || action === "presetValidate") {
    logger.header(action === "presetValidate" ? "ULIS Preset Validate" : "ULIS Validate");

    if (action === "presetValidate") {
      const { presets, cleanup } = remoteRef
        ? await resolveRemotePresets(remoteRef, localPresets, logger, options.signal)
        : localPresetSelection(localPresets);
      try {
        const analysis = analyzePresets({ presets, logger });
        logger.success(
          `Validated ${analysis.project.agents.length} agents, ${analysis.project.skills.length} skills, ${
            Object.keys(analysis.project.mcp.servers).length
          } MCP servers`,
        );
      } finally {
        cleanup();
      }
      return;
    }

    const resolvedSource = planned.remote
      ? await resolveSourceOrRemote({
          source: planned.sourceDir,
          global: planned.globalInstall,
          logger,
          signal: options.signal,
        })
      : undefined;

    // The base clone exists from here on, so every later failure must reach the cleanup.
    let cleanup: () => void = () => {};
    try {
      const sourceDir = resolvedSource?.sourceDir ?? planned.sourceDir;
      const selection = remoteRef
        ? await resolveRemotePresets(remoteRef, localPresets, logger, options.signal)
        : localPresetSelection(localPresets);
      const presets = selection.presets;
      cleanup = selection.cleanup;

      logger.info(`Source: ${redactUserinfo(planned.sourceDir)}`);
      if (presets.length > 0) logger.info(`Presets: ${presets.map((preset) => preset.name).join(", ")}`);
      const analysis = analyzeProject({ sourceDir, presets, logger });
      const extensionCount = Object.values(analysis.project.extensionsConfig).reduce(
        (acc, entry) => acc + (entry?.extensions?.length ?? 0),
        0,
      );
      logger.success(
        `Validated ${analysis.project.agents.length} agents, ${analysis.project.skills.length} skills, ${
          Object.keys(analysis.project.mcp.servers).length
        } MCP servers, ${extensionCount} extensions`,
      );
    } finally {
      cleanup();
      resolvedSource?.cleanup();
    }
    return;
  }

  if (action === "presetInstall") {
    throwIfAborted(options.signal, action);
    if (remoteRef) requireReviewedRemote(state, action, options);
    const { presets, cleanup } = options.prepared
      ? localPresetSelection(options.prepared.presets)
      : localPresetSelection(localPresets);
    throwIfAborted(options.signal, action);
    try {
      await runtimeDependencies.runPresetInstall({
        remoteSources: remoteRef ? [remoteRef] : undefined,
        approvedCommands: options.prepared?.commands,
        destBase: planned.destBase,
        userHome: options.userHome,
        globalInstall: planned.globalInstall,
        platforms: state.platforms,
        backup: state.backup,
        prune: state.prune,
        logger,
        presets,
        installExtensions: state.presetInstallExtensions,
        installSkills: !state.skipExternalSkills,
        signal: options.signal,
      });
    } finally {
      cleanup();
    }
    return;
  }

  if (action === "build" && planned.remote) {
    // A child command line would expose the credentials a remote URL can carry.
    throw new Error(
      "Build writes generated output into the source tree, so it cannot run against a remote source. Use Install instead.",
    );
  }

  if (action === "install" && (planned.remote || remoteRef)) {
    requireReviewedRemote(state, action, options);
    const prepared = options.prepared!;

    const label = redactUserinfo(planned.remote ? planned.sourceDir : (remoteRef ?? ""));
    // In-process: a child given the clone as `--source` would install next to the temp directory, then delete it.
    await runtimeDependencies.runInstall({
      sourceDir: prepared.sourceDir ?? planned.sourceDir,
      sourceLabel: label,
      // Not `true`: with only a remote preset ref, the base source is local and its `.env` still counts.
      sourceIsRemote: planned.remote,
      destBase: planned.destBase,
      userHome: options.userHome,
      globalInstall: planned.globalInstall,
      platforms: state.platforms,
      backup: state.backup,
      prune: state.prune,
      rebuild: state.rebuild,
      logger,
      presets: prepared.presets,
      installExtensions: true,
      installSkills: !state.skipExternalSkills,
      remoteSources: [label],
      approvedCommands: prepared.commands,
      signal: options.signal,
    });
    return;
  }

  await runActionInChildProcess(
    state,
    action,
    logger,
    localPresets.map((preset) => preset.name),
    options.signal,
    options.cwd,
    options.userHome,
  );
}

async function resolveRemotePresets(
  remoteRef: string,
  localPresets: readonly ResolvedPreset[],
  logger: Logger,
  signal: AbortSignal | undefined,
): Promise<PresetSelection> {
  const { presets, cleanup } = await resolvePresets([remoteRef], { nonInteractive: true, logger, signal });
  return { presets: [...localPresets, ...presets], cleanup };
}

interface PresetSelection {
  readonly presets: readonly ResolvedPreset[];
  readonly cleanup: () => void;
}

// Not async: an extra microtask would let an abort land before the installer listens for it.
function localPresetSelection(presets: readonly ResolvedPreset[]): PresetSelection {
  return { presets, cleanup: () => {} };
}

export async function initializeMissingSource(state: TuiState, logger: Logger): Promise<void> {
  if (state.sourceMode === "custom") {
    throw new Error("Custom sources cannot be initialized from the TUI.");
  }

  logger.header("ULIS Init");
  await initCmd({ global: state.sourceMode === "global", logger });
}

async function runActionInChildProcess(
  state: TuiState,
  action: Exclude<TuiAction, "init" | "validate" | "presetValidate" | "presetInstall">,
  logger: Logger,
  presetNames: readonly string[],
  signal?: AbortSignal,
  cwd?: string,
  userHome?: string,
): Promise<void> {
  const entryScript = process.env[ULIS_CLI_ENTRY_ENV] || process.argv[1];
  if (!entryScript) {
    throw new Error("Unable to resolve current CLI entry script.");
  }

  const planned = planSource(state, cwd, userHome);
  const args = [...process.execArgv, entryScript, action, "--source", planned.sourceDir];
  args.push("--target", state.platforms.join(","));
  if (presetNames.length > 0) args.push("--preset", presetNames.join(","));

  if (action === "install") {
    args.push("--yes");
    if (planned.globalInstall) args.push("--global");
    if (!state.rebuild) args.push("--skip-rebuild");
    if (state.backup) args.push("--backup");
    if (!state.prune) args.push("--no-prune");
    if (state.skipExternalSkills) args.push("--skip-external-skills");
  }

  await new Promise<void>((resolve, reject) => {
    const stopped = () => new Error(`${action} stopped by user.`);
    // Spawning now would arm the grace timer with no `close` event to clear it.
    if (signal?.aborted) {
      reject(stopped());
      return;
    }

    const child = runtimeDependencies.spawn(process.execPath, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ULIS_NON_INTERACTIVE: "1" },
    });
    let cancelling = false;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => {
      if (cancelling) return;
      cancelling = true;
      // SIGINT, not a plain kill: the CLI removes its clones on SIGINT.
      child.kill("SIGINT");
      graceTimer = setTimeout(() => {
        graceTimer = undefined;
        child.kill();
        reject(stopped());
      }, CHILD_CANCEL_GRACE_MS);
      graceTimer.unref?.();
    };
    signal?.addEventListener("abort", abort, { once: true });

    const stdout = runtimeDependencies.createInterface({ input: child.stdout });
    stdout.on("line", (line) => {
      forwardChildLogLine(logger, line, "info");
    });

    const stderr = runtimeDependencies.createInterface({ input: child.stderr });
    stderr.on("line", (line) => {
      forwardChildLogLine(logger, line, "warn");
    });

    child.on("error", (error) => reject(error));
    child.on("close", (code) => {
      signal?.removeEventListener("abort", abort);
      if (graceTimer) clearTimeout(graceTimer);
      stdout.close();
      stderr.close();
      if (cancelling) reject(stopped());
      else if (code === 0) resolve();
      else reject(new Error(`${action} exited with code ${code ?? "unknown"}`));
    });
  });
}

function throwIfAborted(signal: AbortSignal | undefined, action: Exclude<TuiAction, "init">): void {
  if (signal?.aborted) throw new Error(`${action} stopped by user.`);
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/gu, "");
}

function forwardChildLogLine(logger: Logger, line: string, fallback: "info" | "warn"): void {
  const text = stripAnsi(line).trim();
  if (text.length === 0) return;

  const match = text.match(/^\[(info|done|warn|error)\]\s*(.*)$/u);
  const level = match?.[1] ?? fallback;
  const message = match?.[2] ?? text;
  if (level === "done") logger.success(message);
  else if (level === "warn") logger.warn(message);
  else if (level === "error") logger.error(message);
  else logger.info(message);
}

export const __test = {
  setRuntimeDependencies(overrides: Partial<RuntimeDependencies>): void {
    runtimeDependencies = { ...runtimeDependencies, ...overrides };
  },
  resetRuntimeDependencies(): void {
    runtimeDependencies = { ...defaultRuntimeDependencies };
  },
};

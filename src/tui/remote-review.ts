import type { Logger } from "../build.js";
import { planRemoteCommands } from "../install/trust-gate.js";
import type { Platform } from "../platforms.js";
import { sanitizeConsentText } from "../utils/redact.js";
import { resolvePresets, type ResolvedPreset } from "../utils/resolve-presets.js";
import { resolveSourceOrRemote } from "../utils/resolve-source.js";
import { planSource, remotePresetRef, reviewFingerprint, selectedPresets } from "./selectors.js";
import {
  PRESET_INSTALL_REVIEW_START_ROW,
  type PlannedSource,
  type PreparedRemoteInstall,
  type TuiScreen,
  type TuiState,
} from "./state-model.js";

export interface PreparedReview extends PreparedRemoteInstall {
  readonly cloneKey: string;
  readonly remotePresets: readonly ResolvedPreset[];
}

interface PrepareSnapshot {
  readonly fingerprint: string;
  readonly platforms: readonly Platform[];
  readonly presetInstallExtensions: boolean;
  readonly skipExternalSkills: boolean;
  readonly localPresets: readonly ResolvedPreset[];
}

// Never spread a host: that reads each accessor once and silently stops writing through.
export interface RemoteReviewHost {
  readonly state: TuiState;
  readonly cwd?: string;
  readonly userHome?: string;
  preparedRemote: PreparedReview | undefined;
  prepareGeneration: number;
  prepareAbort: AbortController | undefined;
  render(): void;
  createLogger(): Logger;
  startSpinner(): void;
  clearSpinner(): void;
  trackCleanup(cleanup: () => void): void;
  untrackCleanup(cleanup: () => void): void;
}

function snapshotPrepareInputs(host: RemoteReviewHost, action: "install" | "presetInstall"): PrepareSnapshot {
  return {
    fingerprint: reviewFingerprint(host.state, action, host.cwd, host.userHome),
    platforms: [...host.state.platforms],
    presetInstallExtensions: host.state.presetInstallExtensions,
    skipExternalSkills: host.state.skipExternalSkills,
    localPresets: selectedPresets(host.state),
  };
}

function publishReview(
  host: RemoteReviewHost,
  action: "install" | "presetInstall",
  plan: PlannedSource,
  remoteRef: string | undefined,
  cloneKey: string,
  snapshot: PrepareSnapshot,
  clone: { sourceDir?: string; remotePresets: readonly ResolvedPreset[]; cleanup: () => void },
): void {
  const presets = [...snapshot.localPresets, ...clone.remotePresets];
  const commands = planRemoteCommands({
    sourceDir: action === "install" ? (clone.sourceDir ?? plan.sourceDir) : undefined,
    presets,
    platforms: snapshot.platforms,
    destBase: plan.destBase,
    userHome: host.userHome,
    globalInstall: plan.globalInstall,
    installExtensions: action === "presetInstall" ? snapshot.presetInstallExtensions : true,
    installSkills: !snapshot.skipExternalSkills,
  });

  host.preparedRemote = {
    action,
    fingerprint: snapshot.fingerprint,
    cloneKey,
    sourceDir: clone.sourceDir,
    remotePresets: clone.remotePresets,
    presets,
    commands,
    cleanup: clone.cleanup,
  };
  host.state.remoteCommands = commands;
  host.state.remoteCommandSource = sanitizeConsentText(plan.remote ? plan.sourceDir : (remoteRef ?? ""));

  const screen = action === "install" ? "installReview" : "presetInstallReview";
  if (host.state.screen !== screen) {
    host.state.screen = screen;
    // Land on "Start", never on a toggle: a confirming Enter must not flip an option instead.
    host.state.cursor = action === "install" ? 0 : PRESET_INSTALL_REVIEW_START_ROW;
  }
}

export function disposePreparedRemote(host: RemoteReviewHost): void {
  host.preparedRemote?.cleanup();
  host.preparedRemote = undefined;
  host.state.remoteCommands = [];
  host.state.remoteCommandSource = "";
}

export async function prepareRemoteInstall(host: RemoteReviewHost, action: "install" | "presetInstall"): Promise<void> {
  const plan = planSource(host.state, host.cwd, host.userHome);
  const remoteRef = remotePresetRef(host.state);
  const cloneKey = JSON.stringify([action, plan.remote ? plan.sourceDir : "", remoteRef ?? "", plan.globalInstall]);

  // The review's own toggles land here: replan from the clone on disk instead of fetching again.
  if (host.prepareAbort == null && host.preparedRemote?.cloneKey === cloneKey) {
    const reused = host.preparedRemote;
    publishReview(host, action, plan, remoteRef, cloneKey, snapshotPrepareInputs(host, action), {
      sourceDir: reused.sourceDir,
      remotePresets: reused.remotePresets,
      cleanup: reused.cleanup,
    });
    host.render();
    return;
  }

  host.prepareAbort?.abort();
  disposePreparedRemote(host);
  const generation = ++host.prepareGeneration;
  const abort = new AbortController();
  host.prepareAbort = abort;

  // Captured with the fingerprint: a change made during the clone must not alter the reviewed plan.
  const snapshot = snapshotPrepareInputs(host, action);
  const cleanups: (() => void)[] = [];
  const disposeAll = () => {
    while (cleanups.length > 0) cleanups.pop()!();
  };
  host.trackCleanup(disposeAll);

  const title = action === "install" ? "Fetch remote source" : "Fetch remote presets";
  const originScreen: TuiScreen = host.state.screen === "running" ? "plan" : host.state.screen;
  host.state.notice = "";
  host.state.logs = [`Starting: ${title}`];
  host.state.screen = "running";
  host.state.runningSpinnerFrame = 0;
  host.startSpinner();
  host.render();

  try {
    const source = plan.remote
      ? await resolveSourceOrRemote({
          source: plan.sourceDir,
          global: plan.globalInstall,
          logger: host.createLogger(),
          signal: abort.signal,
        })
      : undefined;
    if (source) cleanups.push(source.cleanup);

    const remote = remoteRef
      ? await resolvePresets([remoteRef], {
          nonInteractive: true,
          logger: host.createLogger(),
          signal: abort.signal,
        })
      : undefined;
    if (remote) cleanups.push(remote.cleanup);

    if (generation !== host.prepareGeneration) {
      disposeAll();
      return;
    }
    if (abort.signal.aborted) throw new Error(`${title} stopped by user.`);

    host.clearSpinner();
    publishReview(host, action, plan, remoteRef, cloneKey, snapshot, {
      sourceDir: source?.sourceDir,
      remotePresets: remote?.presets ?? [],
      cleanup: disposeAll,
    });
  } catch (error) {
    disposeAll();
    if (generation !== host.prepareGeneration) return;
    host.clearSpinner();
    host.state.screen = originScreen;
    host.state.notice = abort.signal.aborted
      ? `${title} stopped by user.`
      : error instanceof Error
        ? error.message
        : String(error);
    host.state.remoteCommands = [];
    host.state.remoteCommandSource = "";
  } finally {
    host.untrackCleanup(disposeAll);
    if (host.prepareAbort === abort) host.prepareAbort = undefined;
  }
  host.render();
}

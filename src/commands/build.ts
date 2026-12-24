import { runBuild } from "../build.js";
import type { TargetOptionInput } from "../build.js";
import { parsePlatformList, type Platform } from "../platforms.js";
import { createInterruptGuard } from "../utils/interrupt.js";
import { logger as log } from "../utils/logger.js";
import { isRemoteSource, parseRepoUrl } from "../utils/remote-source.js";
import { parsePresetNames, resolvePresets } from "../utils/resolve-presets.js";
import { resolveSource } from "../utils/resolve-source.js";

export interface BuildCmdOptions extends TargetOptionInput {
  readonly global?: boolean;
  readonly source?: string;
  readonly preset?: string | string[];
}

export async function buildCmd(options: BuildCmdOptions = {}): Promise<void> {
  if (options.source && isRemoteSource(options.source)) {
    parseRepoUrl(options.source);
    throw new Error(
      "build writes generated output into the source tree, and a remote source is discarded after the run. " +
        "Use `ulis install --source <url>` instead.",
    );
  }

  const { sourceDir } = resolveSource({ global: options.global, source: options.source });
  const targets = parseTargets(options);
  const nonInteractive = process.env.ULIS_NON_INTERACTIVE === "1" || process.stdin.isTTY !== true;
  const presetNames = options.preset ? parsePresetNames(options.preset) : [];
  // `--preset <url>` still clones here; without the guard a Ctrl-C leaves the clone on disk.
  const guard = createInterruptGuard(presetNames.some(isRemoteSource));

  try {
    const { presets, cleanup } = await guard.track(() =>
      resolvePresets(presetNames, { nonInteractive, logger: log, signal: guard.signal }),
    );
    guard.onCleanup(cleanup);

    runBuild({ sourceDir, targets, logger: log, presets });
  } finally {
    guard.release();
  }
}

export function parseTargets(options: TargetOptionInput): readonly Platform[] | undefined {
  const raw = options.target ?? options.targets;
  if (raw === undefined) return undefined;
  const list = Array.isArray(raw) ? raw : [raw];
  return parsePlatformList(list);
}

import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Logger } from "../build.js";
import { ULIS_PRESETS_DIRNAME, ULIS_SOURCE_DIRNAME } from "../config.js";
import { confirm } from "./prompt.js";
import { hasUnredactableCredential, urlAuthorities } from "./redact.js";
import { fetchRemoteSource, isRemoteSource } from "./remote-source.js";

export interface ResolvedPreset {
  readonly name: string;
  readonly dir: string;
  readonly remoteUrl?: string;
}

export interface ResolvedPresets {
  readonly presets: readonly ResolvedPreset[];
  readonly cleanup: () => void;
}

export interface ResolvePresetsOptions {
  readonly nonInteractive?: boolean;
  readonly onMissing?: "prompt" | "skip" | "error";
  readonly presetsRoot?: string;
  readonly bundledPresetsRoot?: string;
  readonly logger?: Logger;
  readonly signal?: AbortSignal;
}

export function userPresetsRoot(override?: string): string {
  return override ?? join(homedir(), ULIS_SOURCE_DIRNAME, ULIS_PRESETS_DIRNAME);
}

export function bundledPresetsRoot(override?: string): string {
  if (override) return override;
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = dirname(currentFile);
  const candidates = [join(currentDir, "..", "assets", "presets"), join(currentDir, "presets")];
  return candidates.find((candidate) => isDirectory(candidate)) ?? candidates[0]!;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function listPresetDirectories(root: string): readonly string[] {
  if (!isDirectory(root)) return [];
  try {
    return readdirSync(root).filter((entry) => isDirectory(join(root, entry)));
  } catch {
    return [];
  }
}

export function resolvePresetDir(name: string, roots: readonly string[]): string | undefined {
  for (const root of roots) {
    const dir = join(root, name);
    if (isDirectory(dir)) return dir;
  }
  return undefined;
}

// A comma in the authority is userinfo; splitting on it would tear a credential past redaction.
function hasUnsplittableAuthority(entry: string): boolean {
  return hasUnredactableCredential(entry) || urlAuthorities(entry).some((authority) => authority.includes(","));
}

export function parsePresetNames(raw: string | readonly string[]): readonly string[] {
  const list = Array.isArray(raw) ? (raw as string[]) : [raw as string];
  for (const entry of list) {
    if (hasUnsplittableAuthority(entry)) {
      // Echo nothing: the entry may hold a password that no redactor recognises.
      throw new Error(
        "A preset URL must have a plain host, with no comma or whitespace before the path. " +
          "Percent-encode a comma in credentials as %2C. The URL is not shown here because it may " +
          "contain a password.",
      );
    }
  }
  return list.flatMap((entry) => entry.split(",").map((s) => s.trim())).filter(Boolean);
}

export async function resolvePresets(
  names: readonly string[],
  options: ResolvePresetsOptions = {},
): Promise<ResolvedPresets> {
  const cleanups: (() => void)[] = [];
  const cleanup = () => {
    while (cleanups.length > 0) cleanups.pop()!();
  };
  if (names.length === 0) return { presets: [], cleanup };

  const userRoot = userPresetsRoot(options.presetsRoot);
  const bundledRoot = bundledPresetsRoot(options.bundledPresetsRoot);
  const roots = [userRoot, bundledRoot];
  const missingBehavior = options.onMissing ?? (options.nonInteractive ? "error" : "prompt");
  const resolved: ResolvedPreset[] = [];

  try {
    for (const name of names) {
      if (isRemoteSource(name)) {
        // `onMissing` does not apply: skipping a failed clone would silently change what gets installed.
        const remote = await fetchRemoteSource(name, { logger: options.logger, signal: options.signal });
        cleanups.push(remote.cleanup);
        resolved.push({ name: remote.name, dir: remote.dir, remoteUrl: remote.url });
        continue;
      }

      const dir = resolvePresetDir(name, roots);
      if (dir != null) {
        resolved.push({ name, dir });
        continue;
      }

      const missingMessage = `Preset "${name}" not found in ${roots.join(" or ")}.`;
      if (missingBehavior === "skip") {
        continue;
      }
      if (missingBehavior === "error") {
        throw new Error(missingMessage);
      }

      const continueWithoutPreset = await confirm(`${missingMessage} Continue without it?`);
      if (!continueWithoutPreset) {
        throw new Error(`${missingMessage} Aborting.`);
      }
    }
  } catch (error) {
    cleanup();
    throw error;
  }

  return { presets: resolved, cleanup };
}

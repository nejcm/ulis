import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { Logger } from "../build.js";
import { ULIS_SOURCE_DIRNAME } from "../config.js";
import { fetchRemoteSource, isRemoteSource } from "./remote-source.js";

export interface ResolveSourceOptions {
  readonly source?: string;
  readonly global?: boolean;
  readonly homeDir?: string;
  readonly cwd?: string;
  readonly logger?: Logger;
  readonly signal?: AbortSignal;
}

export interface ResolvedSource {
  readonly sourceDir: string;
  readonly destBase: string;
  readonly mode: "source" | "global" | "project" | "remote";
}

export function resolveSource(options: ResolveSourceOptions = {}): ResolvedSource {
  const cwd = options.cwd ?? process.cwd();
  const home = options.homeDir ?? homedir();

  if (options.source) {
    const sourceDir = resolve(cwd, options.source);
    if (!existsSync(sourceDir)) {
      throw new Error(`--source path does not exist: ${sourceDir}`);
    }
    const destBase = options.global ? home : resolve(join(sourceDir, ".."));
    return { sourceDir, destBase, mode: options.global ? "global" : "source" };
  }

  if (options.global) {
    const sourceDir = join(home, ULIS_SOURCE_DIRNAME);
    if (!existsSync(sourceDir)) {
      throw new Error(`Global ulis source not found at ${sourceDir}. Run 'ulis init --global' to scaffold it.`);
    }
    return { sourceDir, destBase: home, mode: "global" };
  }

  const sourceDir = join(cwd, ULIS_SOURCE_DIRNAME);
  if (!existsSync(sourceDir)) {
    throw new Error(
      `No ${ULIS_SOURCE_DIRNAME}/ folder in ${cwd}. Run 'ulis init' to scaffold one, or use '--global' / '--source <path>'.`,
    );
  }
  return { sourceDir, destBase: cwd, mode: "project" };
}

export async function resolveSourceOrRemote(
  options: ResolveSourceOptions = {},
): Promise<ResolvedSource & { cleanup: () => void }> {
  if (!options.source || !isRemoteSource(options.source)) {
    return { ...resolveSource(options), cleanup: () => {} };
  }

  const remote = await fetchRemoteSource(options.source, { logger: options.logger, signal: options.signal });
  return {
    sourceDir: remote.dir,
    destBase: options.global ? (options.homeDir ?? homedir()) : (options.cwd ?? process.cwd()),
    mode: "remote",
    cleanup: remote.cleanup,
  };
}

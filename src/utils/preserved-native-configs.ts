import { existsSync, lstatSync, readFileSync, rmSync } from "node:fs";

import { isSamePath, type Platform } from "../platforms.js";
import {
  configValuesEqual,
  existingFileMode,
  mergeConfigValues,
  patchTomlOverlay,
  parseMergeableConfig,
  readMergeableConfig,
  serializeMergeableConfig,
  writeFileExclusively,
} from "./config-merge.js";
import { getConfigPath, omitConfigPaths, pickConfigPaths, type ConfigPath } from "./config-paths.js";
import { readFile } from "./fs.js";
import { PRESERVED_NATIVE_CONFIGS } from "./preserved-native-configs.data.js";

interface PreservedNativeConfigLogger {
  success(message: string): void;
}

export interface PreservedNativeConfigContext {
  readonly outputDir: string;
  readonly destBase: string;
  readonly userHome: string;
  readonly managedMcpServers?: readonly string[];
  readonly managedMcpProjectServers?: readonly (readonly [string, string])[];
  readonly prune?: boolean;
}

export type Ownership = "file" | "paths";
export type OverlayMode = "json" | "toml" | "yaml";

export interface PreservedNativeConfigSpec {
  readonly platform: Platform;
  readonly label: string;
  // Required: a basename missing here makes the trust preview miss a hook or an MCP server.
  readonly names: readonly string[];
  readonly generatedPath: (context: PreservedNativeConfigContext) => string;
  readonly targetPath: (context: PreservedNativeConfigContext) => string;
  readonly preservedPaths: readonly ConfigPath[];
  readonly mcpKey?: string;
  readonly overlay?: OverlayMode | ((context: PreservedNativeConfigContext) => OverlayMode | undefined);
  readonly ownership?: Ownership | ((context: PreservedNativeConfigContext) => Ownership);
  readonly scope?: "global";
  readonly jsonComments?: true;
  readonly reservedNames?: readonly string[];
}

export interface PreservedNativeConfigEntry {
  readonly label: string;
  readonly generatedPath: string;
  readonly targetPath: string;
  readonly preservedPaths: readonly ConfigPath[];
  readonly mcpKey?: string;
  readonly ownership?: Ownership;
  readonly overlay?: OverlayMode;
  readonly jsonComments?: true;
}

export interface CapturedPreservedNativeConfig extends PreservedNativeConfigEntry {
  readonly preservedConfig: unknown | undefined;
  readonly originalContent?: string;
  readonly prunedMcp?: boolean;
}

// Shown to the user as is: the message names the symlinked file and the fix.
export class UnsafeNativeConfigPathError extends Error {
  constructor(readonly targetPath: string) {
    super(
      `Refusing to write through a symbolic link: ${targetPath}. Remove it, or point it somewhere ULIS is installing to.`,
    );
    this.name = "UnsafeNativeConfigPathError";
  }
}

export class PreservedNativeConfigParseError extends Error {
  constructor(
    readonly targetPath: string,
    cause: unknown,
  ) {
    super(`Failed to parse existing native config at ${targetPath}`, { cause });
    this.name = "PreservedNativeConfigParseError";
  }
}

export const NATIVE_CONFIG_FILENAMES: ReadonlySet<string> = new Set(
  PRESERVED_NATIVE_CONFIGS.flatMap((spec) => spec.names),
);

export function nativeConfigFilenames(platform: Platform): ReadonlySet<string> {
  return new Set(
    PRESERVED_NATIVE_CONFIGS.filter((spec) => spec.platform === platform).flatMap((spec) => [
      ...spec.names,
      ...("reservedNames" in spec ? spec.reservedNames : []),
    ]),
  );
}

export function inactiveNativeConfigFilenames(
  platform: Platform,
  context?: Pick<PreservedNativeConfigContext, "destBase" | "userHome">,
): ReadonlySet<string> {
  return new Set(
    PRESERVED_NATIVE_CONFIGS.filter((spec) => spec.platform === platform).flatMap((spec) => [
      ...(!context || specApplies(spec, context) ? [] : spec.names),
      ...("reservedNames" in spec ? spec.reservedNames : []),
    ]),
  );
}

function specApplies(
  spec: PreservedNativeConfigSpec,
  context: Pick<PreservedNativeConfigContext, "destBase" | "userHome">,
): boolean {
  return spec.scope !== "global" || isSamePath(context.destBase, context.userHome);
}

export function getPreservedNativeConfigEntries(
  platform: Platform,
  context: PreservedNativeConfigContext,
): readonly PreservedNativeConfigEntry[] {
  return PRESERVED_NATIVE_CONFIGS.filter((spec) => spec.platform === platform && specApplies(spec, context)).map(
    (spec) => {
      const rawOwnership = "ownership" in spec ? spec.ownership : undefined;
      const ownership: Ownership =
        typeof rawOwnership === "function" ? rawOwnership(context) : (rawOwnership ?? "file");
      const rawOverlay = "overlay" in spec ? spec.overlay : undefined;
      const overlay = typeof rawOverlay === "function" ? rawOverlay(context) : rawOverlay;
      return {
        label: spec.label,
        generatedPath: spec.generatedPath(context),
        targetPath: spec.targetPath(context),
        preservedPaths: spec.preservedPaths,
        ...("mcpKey" in spec ? { mcpKey: spec.mcpKey } : {}),
        ownership,
        ...(overlay ? { overlay } : {}),
        ...("jsonComments" in spec ? { jsonComments: spec.jsonComments } : {}),
      };
    },
  );
}

export function capturePreservedNativeConfigs(
  platform: Platform,
  context: PreservedNativeConfigContext,
): readonly CapturedPreservedNativeConfig[] {
  return getPreservedNativeConfigEntries(platform, context).map((entry) => {
    const captured = capturePreservedConfig(entry);
    if (!entry.mcpKey) return { ...entry, ...captured };
    const managedPaths = [
      ...(context.managedMcpServers ?? []).map((name) => [entry.mcpKey!, name]),
      ...(platform === "claude" && entry.overlay === "json" ? (context.managedMcpProjectServers ?? []) : []).map(
        ([project, name]) => ["projects", project, "mcpServers", name],
      ),
    ];
    if (managedPaths.length === 0) return { ...entry, ...captured };
    const generated = existsSync(entry.generatedPath) ? readMergeableConfig(entry.generatedPath) : {};
    const paths = managedPaths.filter(
      (path) => context.prune !== false || getConfigPath(generated, path) !== undefined,
    );
    return {
      ...entry,
      ...captured,
      preservedConfig: omitConfigPaths(captured.preservedConfig, paths),
      prunedMcp: paths.length > 0,
    };
  });
}

export function writePreservedNativeConfigs(
  entries: readonly CapturedPreservedNativeConfig[],
  logger?: PreservedNativeConfigLogger,
): void {
  for (const entry of entries) {
    writePreservedNativeConfig(entry, logger);
  }
}

function parseTargetConfig(entry: PreservedNativeConfigEntry, content: string): unknown {
  return parseMergeableConfig(entry.targetPath, content, { jsonComments: entry.jsonComments === true });
}

function capturePreservedConfig(
  entry: PreservedNativeConfigEntry,
): Pick<CapturedPreservedNativeConfig, "preservedConfig" | "originalContent"> {
  if (!existsSync(entry.targetPath)) return { preservedConfig: undefined };
  // Nothing to merge leaves an overlay untouched, so it is not parsed either: an unreadable file stays put.
  if (entry.overlay && !entry.mcpKey && !existsSync(entry.generatedPath)) return { preservedConfig: undefined };

  try {
    const existing = parseTargetConfig(entry, readFile(entry.targetPath));
    if (entry.overlay) {
      return {
        preservedConfig: existing,
        originalContent: readFile(entry.targetPath),
      };
    }

    const preserved =
      entry.ownership === "paths"
        ? omitConfigPaths(existing, entry.preservedPaths)
        : pickConfigPaths(existing, entry.preservedPaths);
    return {
      preservedConfig: Object.keys(preserved).length > 0 ? preserved : undefined,
      originalContent: readFile(entry.targetPath),
    };
  } catch (error) {
    throw new PreservedNativeConfigParseError(entry.targetPath, error);
  }
}

// `writeFile` would follow a symlink planted at the destination; the rename replaces it.
function writeDestinationFile(filePath: string, content: string | Buffer, sourceMode?: number): void {
  refuseSymlinkAt(filePath);
  writeFileExclusively(filePath, content, sourceMode);
}

// Not `copyFileSync`: the exclusive create and the mode rules then live in one writer.
function copyDestinationFile(sourcePath: string, filePath: string): void {
  writeDestinationFile(filePath, readFileSync(sourcePath), existingFileMode(sourcePath));
}

// The writers above are safe without this; it only fails loudly, as the link may be a dotfile manager's.
function refuseSymlinkAt(filePath: string): void {
  let stats;
  try {
    stats = lstatSync(filePath);
  } catch {
    return;
  }
  if (!stats.isSymbolicLink()) return;
  throw new UnsafeNativeConfigPathError(filePath);
}

function writePreservedNativeConfig(entry: CapturedPreservedNativeConfig, logger?: PreservedNativeConfigLogger): void {
  try {
    // Before every branch, also those that do not write: one of them deletes the target.
    refuseSymlinkAt(entry.targetPath);
    if (!existsSync(entry.generatedPath)) {
      if (
        (entry.overlay && !entry.prunedMcp && existsSync(entry.targetPath)) ||
        (entry.originalContent !== undefined &&
          configValuesEqual(parseTargetConfig(entry, entry.originalContent), entry.preservedConfig))
      ) {
        logger?.success(`${entry.label} (preserved)`);
        return;
      }
      if (entry.preservedConfig !== undefined) {
        writeDestinationFile(
          entry.targetPath,
          entry.overlay === "toml" && entry.originalContent !== undefined
            ? patchTomlOverlay(entry.originalContent, "", entry.preservedConfig)
            : serializeMergeableConfig(entry.targetPath, entry.preservedConfig),
        );
        logger?.success(`${entry.label} (preserved)`);
      } else if (existsSync(entry.targetPath)) {
        removePath(entry.targetPath);
        logger?.success(`${entry.label} (removed)`);
      }
      return;
    }

    if (entry.preservedConfig === undefined) {
      copyDestinationFile(entry.generatedPath, entry.targetPath);
      logger?.success(`${entry.label} (copied)`);
      return;
    }

    const generatedContent = readFile(entry.generatedPath);
    // A raw fragment with no generated counterpart is copied with its comments.
    const generated = parseMergeableConfig(entry.generatedPath, generatedContent, {
      jsonComments: entry.jsonComments === true,
    });
    const merged = mergeConfigValues(generated, mergeConfigValues(entry.preservedConfig, generated));
    if (
      entry.originalContent !== undefined &&
      configValuesEqual(parseTargetConfig(entry, entry.originalContent), merged)
    ) {
      writeDestinationFile(entry.targetPath, entry.originalContent);
    } else if (entry.overlay === "toml") {
      const existingContent = entry.originalContent ?? readFile(entry.targetPath);
      writeDestinationFile(entry.targetPath, patchTomlOverlay(existingContent, generatedContent, merged));
    } else {
      writeDestinationFile(entry.targetPath, serializeMergeableConfig(entry.targetPath, merged));
    }
    logger?.success(`${entry.label} (merged)`);
  } catch (error) {
    if (error instanceof UnsafeNativeConfigPathError) throw error;
    throw new Error(`Failed to merge preserved native config ${entry.generatedPath} -> ${entry.targetPath}`, {
      cause: error,
    });
  }
}

function removePath(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

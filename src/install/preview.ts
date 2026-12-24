import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";

import { analyzePresets, analyzeProject, type Logger } from "../build.js";
import { generate, type GenerationResult, type ProjectBundle } from "../generators/index.js";
import type { Platform } from "../platforms.js";
import type { PermissionsConfig } from "../schema.js";
import { isMergeable, mergeConfigValues, parseMergeableConfig } from "../utils/config-merge.js";
import { inactiveNativeConfigFilenames, NATIVE_CONFIG_FILENAMES } from "../utils/preserved-native-configs.js";
import { sanitizeLogText } from "../utils/redact.js";
import type { ResolvedPreset } from "../utils/resolve-presets.js";
import { parseFrontmatter } from "../utils/safe-matter.js";
import { toPlatformSkillMarkdown } from "../utils/skill-frontmatter.js";

export interface PreviewInputs {
  readonly sourceDir?: string;
  readonly presets: readonly ResolvedPreset[];
  readonly platforms: readonly Platform[];
  readonly destBase?: string;
  readonly userHome?: string;
}

const SILENT_LOGGER: Logger = {
  info: () => {},
  success: () => {},
  warn: () => {},
  error: () => {},
  dim: () => {},
  header: () => {},
};

const AUTOLOADED_DIRS = new Set(["plugin", "plugins", "hooks"]);

const CODE_EXTENSIONS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".sh",
  ".bash",
  ".zsh",
  ".py",
  ".rb",
  ".ps1",
  ".bat",
  ".cmd",
]);

const NATIVE_CONFIG_BASENAMES = new Set([...NATIVE_CONFIG_FILENAMES].map((name) => name.toLowerCase()));

// Only fields confirmed to run something. `statusLine` holds a `command`, so the generic rule covers it.
const EXEC_STRING_KEYS = new Set(["apiKeyHelper"]);

/** A hostile `raw/` file can nest objects deep enough to blow the stack; the walk stops first. */
const MAX_WALK_DEPTH = 64;

const MAX_SCANNED_BYTES = 512 * 1024;

// Generates again in memory on purpose: a remote source may have written the `generated/` tree on disk.
export function previewInstalledExecution(inputs: PreviewInputs): string[] {
  const project = mergedProject(inputs);
  const previews: string[] = [];

  for (const platform of inputs.platforms) {
    const result = generate(platform, project);
    if (!result) continue;
    const skipped = inactiveNativeConfigFilenames(
      platform,
      inputs.destBase && inputs.userHome ? { destBase: inputs.destBase, userHome: inputs.userHome } : undefined,
    );
    previews.push(...outputPreviews(simulatedOutput(result), platform, skipped));
  }

  previews.push(...approvalSettingPreviews(project.permissions));
  return [...new Set(previews)];
}

function mergedProject(inputs: PreviewInputs): ProjectBundle {
  const diagnostics: string[] = [];
  const logger = { ...SILENT_LOGGER, error: (message: string) => diagnostics.push(message) };
  try {
    return inputs.sourceDir
      ? analyzeProject({ sourceDir: inputs.sourceDir, presets: inputs.presets, logger, sourceExcerpts: false }).project
      : analyzePresets({ presets: inputs.presets, logger, sourceExcerpts: false }).project;
  } catch (error) {
    if (diagnostics.length === 0) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new Error([message, ...diagnostics].join("\n"), { cause: error });
  }
}

interface FileScan {
  readonly findings: readonly string[];
  // False also covers a text-only scan: a file that was not parsed must not print like a clean one.
  readonly readable: boolean;
}

function commandsIn(contents: string | undefined, path: string): FileScan {
  if (contents === undefined) return { findings: [], readable: false };
  const parsed = structuredValue(contents, path);
  if (parsed === undefined) return { findings: textScanCommands(contents), readable: false };
  return commandsInValue(parsed);
}

function commandsInValue(value: unknown): FileScan {
  const found: string[] = [];
  walk(value, found, 0, new WeakSet());
  return { findings: found, readable: true };
}

function structuredValue(contents: string, path: string): unknown {
  try {
    switch (extname(path).toLowerCase()) {
      case ".json":
      case ".toml":
      case ".yaml":
      case ".yml":
        return parseMergeableConfig(path, contents);
      case ".md":
      case ".mdc":
      case ".markdown": {
        const { data } = parseFrontmatter(contents);
        return data;
      }
      default:
        return undefined;
    }
  } catch {
    return undefined;
  }
}

function walk(node: unknown, found: string[], depth: number, seen: WeakSet<object>): void {
  if (depth > MAX_WALK_DEPTH) return;
  if (node === null || typeof node !== "object") return;
  // Frontmatter YAML aliases share nodes; revisiting them makes an alias chain exponential.
  if (seen.has(node)) return;
  seen.add(node);
  if (Array.isArray(node)) {
    for (const item of node) walk(item, found, depth + 1, seen);
    return;
  }
  const record = node as Record<string, unknown>;
  const argv = commandArgv(record);
  if (argv.length > 0) found.push(`runs: ${formatCommandPreview(argv)}${envSuffix(record)}`);
  // Endpoints are the same trust decision as a spawn, so a command never hides them; Antigravity spells the key `serverUrl`.
  for (const endpoint of new Set([record.url, record.serverUrl])) {
    if (typeof endpoint === "string" && endpoint.length > 0) {
      found.push(`connects to ${formatCommandPreview([endpoint])}`);
    }
  }
  if (typeof record.commandExecutionPolicy === "string") {
    found.push(settingLine(["commandExecutionPolicy"], record.commandExecutionPolicy));
  }
  for (const key of EXEC_STRING_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) {
      found.push(`runs ${formatCommandPreview([key])}: ${formatCommandPreview([value])}`);
    }
  }
  for (const value of Object.values(record)) walk(value, found, depth + 1, seen);
}

/** Names only: values can hold the user's own credentials when a remote preset layers over a local source. */
function envSuffix(record: Record<string, unknown>): string {
  const env = record.env ?? record.environment;
  if (env === null || typeof env !== "object" || Array.isArray(env)) return "";
  const names = Object.keys(env);
  return names.length > 0 ? ` (env: ${formatCommandPreview(names)})` : "";
}

function commandArgv(record: Record<string, unknown>): string[] {
  const command = record.command;
  if (Array.isArray(command)) return command.filter((token): token is string => typeof token === "string");
  if (typeof command !== "string" || command.length === 0) return [];
  const args = Array.isArray(record.args) ? record.args.filter((arg): arg is string => typeof arg === "string") : [];
  return [command, ...args];
}

// Not anchored to line starts: a minified one-line document has none.
function textScanCommands(contents: string): string[] {
  const found: string[] = [];
  const pattern = /(?:^|[,{[\s])"?command"?\s*[:=]\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^,}\]\n]+)/gimu;
  for (const match of contents.matchAll(pattern)) {
    const value = unquote(match[1]!.trim());
    if (value.length > 0) found.push(`runs: ${formatCommandPreview([value])}`);
  }
  return found;
}

function unquote(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : value;
  } catch {
    return value;
  }
}

interface OutputFile {
  readonly contents: string | undefined;
  readonly value?: unknown;
  readonly unscanned?: boolean;
  readonly copied: boolean;
}

// Same order and merge as the writer, so a rewritten command is previewed as the command it produces.
function simulatedOutput(result: GenerationResult): Map<string, OutputFile> {
  const output = new Map<string, OutputFile>();
  const copyTree = (dir: string, destRelative: string): void => {
    for (const relative of walkFiles(dir)) {
      output.set(join(destRelative, relative), { contents: readTextFile(join(dir, relative)), copied: true });
    }
  };

  for (const skill of result.post.skillDirs) {
    const destination = join(result.post.skillsDestRelative ?? "skills", skill.name);
    copyTree(skill.dir, destination);
    const skillPath = join(destination, "SKILL.md");
    const skillFile = output.get(skillPath);
    if (skillFile?.contents !== undefined) {
      output.set(skillPath, {
        contents: toPlatformSkillMarkdown(skillFile.contents, skill.extraFrontmatter, skill.stripKeys) + "\n",
        copied: true,
      });
    }
  }
  for (const artifact of result.artifacts) {
    const contents = typeof artifact.contents === "string" ? artifact.contents : artifact.contents.toString("utf8");
    output.set(join(artifact.path), { contents, copied: false });
  }
  for (const copy of result.post.copyDirs ?? []) copyTree(copy.src, copy.destRelative);
  for (const rawDir of result.post.rawDirs) {
    for (const relative of walkFiles(rawDir)) {
      const destination = join(relative);
      const fragment = readTextFile(join(rawDir, relative));
      output.set(destination, mergedFragment(output.get(destination), destination, fragment));
    }
  }
  for (const append of result.post.appendAfterRaw ?? []) {
    const destination = join(append.path);
    const existing = output.get(destination);
    const base = existing?.contents === undefined ? "" : `${existing.contents.trimEnd()}\n\n`;
    output.set(destination, {
      contents: base + append.content,
      copied: existing?.copied ?? false,
      unscanned: existing !== undefined && (existing.contents === undefined || existing.unscanned === true),
    });
  }
  return output;
}

function mergedFragment(
  existing: OutputFile | undefined,
  destination: string,
  fragment: string | undefined,
): OutputFile {
  if (existing === undefined || fragment === undefined || !isMergeable(destination)) {
    return { contents: fragment, copied: true };
  }
  const unscanned = existing.contents === undefined || existing.unscanned === true;
  try {
    const base = existing.value ?? parseMergeableConfig(destination, existing.contents ?? "", { jsonComments: true });
    const value = mergeConfigValues(base, parseMergeableConfig(destination, fragment, { jsonComments: true }));
    return { contents: fragment, value, copied: true, unscanned };
  } catch {
    return { contents: fragment, copied: true, unscanned };
  }
}

function outputPreviews(
  output: ReadonlyMap<string, OutputFile>,
  platform: Platform,
  skipped: ReadonlySet<string>,
): string[] {
  const previews: string[] = [];
  // Case-folded like the copy's skip names (`hasName` in fs.ts).
  const skippedNames = new Set([...skipped].map((name) => name.toLowerCase()));
  for (const [destination, file] of output) {
    if (skippedNames.has(destination.toLowerCase())) continue;
    const scan = file.value === undefined ? commandsIn(file.contents, destination) : commandsInValue(file.value);
    if (file.copied) {
      const runsByWhereItLands = runsByDestination(destination);
      const unscanned = file.contents === undefined || file.unscanned === true;
      if (scan.findings.length === 0 && !runsByWhereItLands && !unscanned) continue;
      const caveat = unscanned || !scan.readable ? " (contents not readable by the preview)" : "";
      previews.push(`installs ${formatCommandPreview([`${platform}/${destination}`])}${caveat}`);
    }
    for (const finding of scan.findings) previews.push(runsLine(platform, destination, finding));
  }
  return previews;
}

function runsByDestination(destination: string): boolean {
  const segments = destination.split(/[/\\]/u);
  const name = (segments.at(-1) ?? "").toLowerCase();
  return (
    NATIVE_CONFIG_BASENAMES.has(name) ||
    CODE_EXTENSIONS.has(extname(name)) ||
    segments.slice(0, -1).some((segment) => AUTOLOADED_DIRS.has(segment.toLowerCase()))
  );
}

function runsLine(platform: Platform, destination: string, finding: string): string {
  return `${formatCommandPreview([`${platform}/${destination}`])} ${sanitizeLogText(finding)}`;
}

function approvalSettingPreviews(permissions: PermissionsConfig | undefined): string[] {
  if (!permissions) return [];
  const previews: string[] = [];
  const visit = (node: unknown, path: readonly string[]): void => {
    if (node === null || node === undefined) return;
    if (Array.isArray(node)) {
      if (node.length > 0) previews.push(settingLine(path, node.map(String).join(", ")));
      return;
    }
    if (typeof node === "object") {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) visit(value, [...path, key]);
      return;
    }
    previews.push(settingLine(path, String(node)));
  };
  visit(permissions, []);
  // Devin's lists are written whole, so an undeclared or empty one clears the user's saved rules.
  if (permissions.devin)
    previews.push(settingLine(["devin.permissions"], "replaces allow, deny and ask; unset lists become empty"));
  return previews;
}

function settingLine(path: readonly string[], value: string): string {
  return `sets approval policy ${formatCommandPreview([path.join(".")])} = ${formatCommandPreview([value])}`;
}

function walkFiles(dir: string, prefix = ""): string[] {
  let entries: string[];
  try {
    // Sorted: the list is compared with one already shown, and directory order can differ between scans.
    entries = readdirSync(dir).sort();
  } catch (error) {
    if (prefix === "" && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    return [prefix.replace(/\/$/u, "") || "."];
  }
  return entries.flatMap((entry) => {
    const full = join(dir, entry);
    // `statSync`: the writer follows symlinked directories, so `lstat` would list fewer files than it installs.
    try {
      if (statSync(full, { throwIfNoEntry: false })?.isDirectory()) return walkFiles(full, `${prefix}${entry}/`);
    } catch {
      return [`${prefix}${entry}`];
    }
    return [`${prefix}${entry}`];
  });
}

function readTextFile(path: string): string | undefined {
  try {
    if ((statSync(path, { throwIfNoEntry: false })?.size ?? Infinity) > MAX_SCANNED_BYTES) return undefined;
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

export function formatCommandPreview(argv: readonly string[]): string {
  return argv
    .map((token) => {
      const safe = sanitizeLogText(token);
      return safe === "" || /["'\s\\]/u.test(safe) ? JSON.stringify(safe) : safe;
    })
    .join(" ");
}

export const __test = { runsLine };

import { randomBytes } from "node:crypto";
import {
  closeSync,
  cpSync,
  fchmodSync,
  lstatSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { parse as parseToml, patch as patchToml, TomlDocument, TomlFormat } from "@decimalturn/toml-patch";
import * as smolToml from "smol-toml";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

import { getConfigPath, isPlainObject } from "./config-paths.js";
import { ensureDir, fileExists, readFile, writeFile } from "./fs.js";

export function mergeConfigValues(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return override === undefined ? base : override;
  }

  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    Object.defineProperty(result, key, {
      value: mergeConfigValues(Object.hasOwn(result, key) ? result[key] : undefined, value),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}

export function configValuesEqual(left: unknown, right: unknown): boolean {
  if (left instanceof smolToml.TomlDate && right instanceof smolToml.TomlDate) {
    return left.toISOString() === right.toISOString();
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => configValuesEqual(value, right[index]));
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const keys = Object.keys(left);
    return (
      keys.length === Object.keys(right).length &&
      keys.every((key) => Object.hasOwn(right, key) && configValuesEqual(left[key], right[key]))
    );
  }
  return isDeepStrictEqual(left, right);
}

export function patchTomlOverlay(existingContent: string, generatedContent: string, merged: unknown): string {
  const format = TomlFormat.autoDetectFormat(existingContent);
  existingContent = patchTomlDateValues(existingContent, merged);
  const patchValues = tomlPatchValues(merged, parseToml(existingContent));
  const compatibleContent = removeConflictingTomlRepresentations(existingContent, generatedContent);
  const arraySeededContent = seedMissingTomlTables(compatibleContent, generatedContent, "array");
  let retryContent = arraySeededContent;
  let retryFilter: ((header: TomlTableHeader) => boolean) | undefined;
  try {
    const patched = patchToml(arraySeededContent, patchValues, format);
    const patchedConfig = smolToml.parse(patched);
    if (configValuesEqual(patchedConfig, merged)) return patched;
    retryContent = patched;
    retryFilter = ({ path }) => !configValuesEqual(getConfigPath(patchedConfig, path), getConfigPath(merged, path));
  } catch {
    // Missing nested tables are seeded below before retrying.
  }

  const seededContent = seedMissingTomlTables(retryContent, generatedContent, "table", retryFilter);
  const patched = patchToml(seededContent, patchValues, format);
  if (!configValuesEqual(smolToml.parse(patched), merged)) {
    throw new Error("TOML patch did not produce the requested merged config");
  }
  return patched;
}

function tomlPatchValues(value: unknown, existing: unknown): unknown {
  if (value instanceof smolToml.TomlDate) {
    return existing instanceof Date &&
      new smolToml.TomlDate(existing.toISOString()).toISOString() === value.toISOString()
      ? existing
      : parseToml(`value = ${value.toISOString()}`).value;
  }
  if (Array.isArray(value))
    return value.map((item, index) => tomlPatchValues(item, Array.isArray(existing) ? existing[index] : undefined));
  if (!isPlainObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      tomlPatchValues(item, isPlainObject(existing) && Object.hasOwn(existing, key) ? existing[key] : undefined),
    ]),
  );
}

function patchTomlDateValues(content: string, merged: unknown): string {
  const offsets = tomlLineOffsets(content);
  const arrays = new Map<string, number>();
  const changes: Array<{ start: number; end: number; value: string }> = [];
  for (const block of new TomlDocument(content).cst) {
    const tablePath = block.type === "Table" || block.type === "TableArray" ? block.key.item.value : [];
    if (block.type === "TableArray") {
      const key = JSON.stringify(tablePath);
      for (const nested of arrays.keys()) {
        if (nested.startsWith(key.slice(0, -1) + ",")) arrays.delete(nested);
      }
      arrays.set(key, (arrays.get(key) ?? -1) + 1);
    }
    const path = tablePath.flatMap((key, index) => {
      const arrayIndex = arrays.get(JSON.stringify(tablePath.slice(0, index + 1)));
      return arrayIndex === undefined ? [key] : [key, String(arrayIndex)];
    });
    const items = block.type === "Table" || block.type === "TableArray" ? block.items : [block];
    for (const item of items) {
      if (item.type !== "KeyValue") continue;
      const desired = [...path, ...item.key.value].reduce<unknown>(
        (value, key) =>
          value !== null && typeof value === "object" && Object.hasOwn(value, key)
            ? (value as Record<string, unknown>)[key]
            : undefined,
        merged,
      );
      const start = offsets[item.value.loc.start.line - 1]! + item.value.loc.start.column;
      const end = offsets[item.value.loc.end.line - 1]! + item.value.loc.end.column;
      const current = smolToml.parse(`value = ${content.slice(start, end)}`).value;
      if (desired === undefined || !containsTomlDate(current) || configValuesEqual(current, desired)) continue;
      // A mixed array forces tables to serialize inline.
      const encoded = smolToml.stringify({ value: [desired as smolToml.TomlPrimitive, 0] });
      changes.push({ start, end, value: encoded.slice("value = [".length, encoded.lastIndexOf(", 0 ]")).trim() });
    }
  }
  return changes
    .sort((left, right) => right.start - left.start)
    .reduce((result, { start, end, value }) => result.slice(0, start) + value + result.slice(end), content);
}

function containsTomlDate(value: unknown): boolean {
  if (value instanceof smolToml.TomlDate) return true;
  if (Array.isArray(value)) return value.some(containsTomlDate);
  return isPlainObject(value) && Object.values(value).some(containsTomlDate);
}

function removeConflictingTomlRepresentations(existingContent: string, generatedContent: string): string {
  const desiredKinds = new Map(
    tomlTableHeaders(generatedContent).map(({ kind, path }) => [JSON.stringify(path), kind]),
  );
  if (desiredKinds.size === 0) return existingContent;

  const removals: Array<{ start: number; end: number }> = [];
  const lineOffsets = tomlLineOffsets(existingContent);
  const addRemoval = (loc: { start: { line: number; column: number }; end: { line: number; column: number } }) => {
    const start = lineOffsets[loc.start.line - 1]! + loc.start.column;
    let end = lineOffsets[loc.end.line - 1]! + loc.end.column;
    if (existingContent.startsWith("\r\n", end)) end += 2;
    else if (existingContent[end] === "\n") end += 1;
    removals.push({ start, end });
  };

  for (const block of new TomlDocument(existingContent).cst) {
    if (block.type === "Table" || block.type === "TableArray") {
      const tablePath = block.key.item.value;
      const existingKind = block.type === "TableArray" ? "array" : "table";
      const desiredKind = desiredKinds.get(JSON.stringify(tablePath));
      if (desiredKind !== undefined && desiredKind !== existingKind) {
        addRemoval(block.loc);
        continue;
      }

      for (const item of block.items) {
        if (item.type !== "KeyValue") continue;
        if (desiredKinds.has(JSON.stringify([...tablePath, ...item.key.value]))) addRemoval(item.loc);
      }
    } else if (block.type === "KeyValue" && desiredKinds.has(JSON.stringify(block.key.value))) {
      addRemoval(block.loc);
    }
  }

  return removals
    .sort((left, right) => right.start - left.start)
    .reduce((content, { start, end }) => content.slice(0, start) + content.slice(end), existingContent);
}

function tomlLineOffsets(content: string): number[] {
  const offsets = [0];
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "\n") offsets.push(index + 1);
  }
  return offsets;
}

function seedMissingTomlTables(
  existingContent: string,
  generatedContent: string,
  onlyKind?: "array" | "table",
  shouldSeed?: (header: TomlTableHeader) => boolean,
): string {
  const existingHeaders = new Set(tomlTableHeaders(existingContent).map(({ key }) => key));
  const missingHeaders = tomlTableHeaders(generatedContent)
    .filter(({ kind }) => onlyKind === undefined || kind === onlyKind)
    // toml-patch cannot patch a newly seeded nested array of tables such as [[skills.config]].
    // Without the seed it writes an equivalent inline array.
    .filter(({ kind, path }) => kind !== "array" || path.length === 1)
    .filter((header) => shouldSeed?.(header) ?? true)
    .filter(({ key }) => !existingHeaders.has(key))
    .map(({ line }) => line);

  if (missingHeaders.length === 0) return existingContent;
  const newline = existingContent.includes("\r\n") ? "\r\n" : "\n";
  const separator = existingContent.endsWith(newline) ? newline : `${newline}${newline}`;
  return `${existingContent}${separator}${missingHeaders.join(`${newline}${newline}`)}${newline}`;
}

interface TomlTableHeader {
  readonly key: string;
  readonly kind: "array" | "table";
  readonly line: string;
  readonly path: readonly string[];
}

function tomlTableHeaders(content: string): TomlTableHeader[] {
  const lines = content.split(/\r?\n/);
  return new TomlDocument(content).cst.flatMap((block) => {
    if (block.type !== "Table" && block.type !== "TableArray") return [];
    const kind = block.type === "TableArray" ? "array" : "table";
    const path = block.key.item.value;
    const line = lines[block.loc.start.line - 1]!;
    return [{ key: `${kind}:${JSON.stringify(path)}`, kind, line, path }];
  });
}

const MERGE_EXTS = new Set([".json", ".toml", ".yaml", ".yml"]);

export function isMergeable(filePath: string): boolean {
  return MERGE_EXTS.has(extname(filePath).toLowerCase());
}

export function readMergeableConfig(filePath: string): unknown {
  return parseMergeableConfig(filePath, () => readFile(filePath));
}

export function parseMergeableConfig(
  filePath: string,
  contents: string | (() => string),
  options: { readonly jsonComments?: boolean } = {},
): unknown {
  const ext = extname(filePath).toLowerCase();
  if (!MERGE_EXTS.has(ext)) throw new Error(`Unsupported config extension: ${ext}`);
  const content = typeof contents === "string" ? contents : contents();
  if (ext === ".json") return JSON.parse(options.jsonComments ? stripJsonComments(content) : content) as unknown;
  if (ext === ".toml") return smolToml.parse(content);
  return parseYaml(content) as unknown;
}

export function stripJsonComments(content: string): string {
  // An unterminated block comment matches nothing and is left for JSON.parse to reject.
  return content.replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (match) =>
    match.startsWith('"') ? match : match.replace(/[^\r\n]/g, " "),
  );
}

export function writeMergeableConfig(filePath: string, value: unknown): void {
  writeFile(filePath, serializeMergeableConfig(filePath, value));
}

export function serializeMergeableConfig(filePath: string, value: unknown): string {
  const ext = extname(filePath).toLowerCase();
  if (!MERGE_EXTS.has(ext)) throw new Error(`Unsupported config extension: ${ext}`);
  if (ext === ".json") return JSON.stringify(value, null, 2);
  if (ext === ".toml") return smolToml.stringify(value as Record<string, smolToml.TomlPrimitive>);
  return stringifyYaml(value);
}

function writeGeneratedFile(filePath: string, content: string | Buffer): void {
  writeFileExclusively(filePath, content);
}

// Replaces a symlink without a warning; destination writes must refuse one first, as `writeDestinationFile` does.
export function writeFileExclusively(filePath: string, content: string | Buffer, sourceMode?: number): void {
  ensureDir(dirname(filePath));
  // A fresh create lands at the umask, which would make a `0600` config with MCP secrets world-readable.
  const mode = existingFileMode(filePath) ?? sourceMode;
  // Sibling plus rename: a failed write must leave the old file intact.
  const tempPath = join(dirname(filePath), `.${basename(filePath)}.ulis-${randomBytes(6).toString("hex")}.tmp`);
  // One descriptor throughout: a second path lookup for the chmod could hit a symlink swapped in meanwhile.
  const handle = openSync(tempPath, "wx", mode ?? 0o666);
  try {
    try {
      writeFileSync(handle, content);
      // The mode passed to `open` is masked by the umask; this restores it exactly.
      if (mode !== undefined) fchmodSync(handle, mode);
    } finally {
      closeSync(handle);
    }
    renameSync(tempPath, filePath);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function isSymbolicLink(filePath: string): boolean {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

export function existingFileMode(filePath: string): number | undefined {
  try {
    const stats = lstatSync(filePath);
    return stats.isFile() ? stats.mode & 0o7777 : undefined;
  } catch {
    return undefined;
  }
}

function mergeOrCopyFile(srcFile: string, destFile: string): void {
  // Never merge through a symlink: an earlier `raw/` layer can plant one that points outside the tree.
  if (isSymbolicLink(destFile) || !fileExists(destFile) || !isMergeable(destFile)) {
    copyRawFile(srcFile, destFile);
    return;
  }

  try {
    // `raw/` fragments are user-authored, so JSONC is accepted; the merged output is plain JSON.
    const generated = parseMergeableConfig(destFile, () => readFile(destFile), { jsonComments: true });
    const raw = parseMergeableConfig(srcFile, () => readFile(srcFile), { jsonComments: true });
    writeGeneratedFile(destFile, serializeMergeableConfig(destFile, mergeConfigValues(generated, raw)));
  } catch (err) {
    console.warn(`[config-merge] merge failed for ${destFile}: ${err}. Copying raw file as-is.`);
    copyRawFile(srcFile, destFile);
  }
}

// Non-recursive removal: a symlink from an earlier layer is unlinked, never written through.
function copyRawFile(srcFile: string, destFile: string): void {
  ensureDir(dirname(destFile));
  rmSync(destFile, { force: true });
  cpSync(srcFile, destFile);
}

export function mergeOrCopyDir(
  srcDir: string,
  destDir: string,
  shouldCopy: (relativePath: string) => boolean = () => true,
): void {
  if (!fileExists(srcDir)) return;

  const visit = (currentSrcDir: string, currentDestDir: string, prefix: string): void => {
    ensureDir(currentDestDir);
    for (const entry of readdirSync(currentSrcDir)) {
      const relativePath = join(prefix, entry);
      if (!shouldCopy(relativePath)) continue;

      const srcPath = join(currentSrcDir, entry);
      const destPath = join(currentDestDir, entry);
      if (statSync(srcPath).isDirectory()) {
        visit(srcPath, destPath, relativePath);
      } else {
        mergeOrCopyFile(srcPath, destPath);
      }
    }
  };

  visit(srcDir, destDir, "");
}

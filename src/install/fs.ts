import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeSync,
  type Stats,
} from "node:fs";
import { join, relative, sep } from "node:path";

import type { Logger } from "../build.js";
import { InstallError } from "./errors.js";

export interface NamedDirectoryCopyRule {
  readonly alternateRelativeDirs?: readonly string[];
}

export interface CopyPlatformContentsOptions {
  readonly logger?: Logger;
  readonly skipNames?: ReadonlySet<string>;
  readonly namedDirectories?: Readonly<Record<string, NamedDirectoryCopyRule>>;
  readonly pruneExtraNames?: boolean;
  readonly previouslyManagedRootEntries?: readonly string[];
  readonly currentManagedRootEntries?: readonly string[];
  readonly finalSweep?: boolean;
  readonly previouslyManagedEntries?: readonly string[];
  readonly onWritten?: (relativePath: string) => void;
}

export function backupPath(targetPath: string, timestamp: string, attempt = 1): string {
  return `${targetPath}.${timestamp}${attempt > 1 ? `-${attempt}` : ""}.backup`;
}

export function ensureDir(dirPath: string): void {
  try {
    mkdirSync(dirPath, { recursive: true });
  } catch (error) {
    throw new InstallError(`Failed to create directory: ${dirPath}`, error);
  }
}

export function readDirectoryEntries(dirPath: string): readonly string[] {
  try {
    return readdirSync(dirPath);
  } catch (error) {
    throw new InstallError(`Failed to list directory: ${dirPath}`, error);
  }
}

export function removePath(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch (error) {
    throw new InstallError(`Failed to remove path: ${path}`, error);
  }
}

export function copyPath(sourcePath: string, targetPath: string): void {
  try {
    cpSync(sourcePath, targetPath, { recursive: true });
  } catch (error) {
    throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}`, error);
  }
}

export function copyPlatformContents(
  sourceDir: string,
  targetDir: string,
  options: CopyPlatformContentsOptions = {},
): void {
  const {
    logger,
    skipNames = new Set(),
    namedDirectories = {},
    finalSweep = true,
    previouslyManagedEntries,
    onWritten,
  } = options;
  const relativeTo = (path: string) => relative(targetDir, path).split(sep).join("/");
  const recordWritten = onWritten && ((path: string) => onWritten(relativeTo(path)));
  const managed = new Set(previouslyManagedEntries);
  const onReplaced =
    previouslyManagedEntries &&
    ((path: string) => {
      const entry = relativeTo(path);
      if (!managed.has(entry)) logger?.warn(`Replacing ${entry}: not written by a previous ULIS install`);
    });
  ensureDir(targetDir);
  if (!existsSync(sourceDir)) {
    throw new InstallError(`Generated platform directory does not exist: ${sourceDir}`);
  }

  const entries = readDirectoryEntries(sourceDir);
  // Only what blocks the copy goes now; the rest waits until every write has succeeded.
  sweepStaleRootEntries(targetDir, options, (entry) => blocksSourceFile(sourceDir, entry));

  for (const entry of entries) {
    if (hasName(skipNames, entry)) {
      continue;
    }

    const sourcePath = join(sourceDir, entry);
    const targetPath = join(targetDir, entry);
    const namedDirectory = findNamedDirectory(namedDirectories, entry);
    if (namedDirectory) {
      copyNamedDirectory(sourcePath, targetPath, namedDirectory, logger, recordWritten, onReplaced);
      logger?.success(entry);
      continue;
    }

    copyIntoTarget(sourcePath, targetPath, undefined, recordWritten);
    logger?.success(entry);
  }
  if (finalSweep) sweepStaleRootEntries(targetDir, options);
}

export function sweepStaleRootEntries(
  targetDir: string,
  options: CopyPlatformContentsOptions,
  only?: (entry: string) => boolean,
): void {
  const {
    skipNames = new Set(),
    namedDirectories = {},
    previouslyManagedRootEntries,
    currentManagedRootEntries,
  } = options;
  // Without a current list, the sweep would remove everything the last install recorded.
  if (!options.pruneExtraNames || !currentManagedRootEntries) return;
  pruneExtraTargetEntries(
    targetDir,
    currentManagedRootEntries,
    previouslyManagedRootEntries,
    skipNames,
    namedDirectories,
    only,
  );
}

function blocksSourceFile(sourceDir: string, entry: string): boolean {
  const parts = entry.split("/");
  return parts
    .slice(0, -1)
    .some((_, depth) => statsOf(join(sourceDir, ...parts.slice(0, depth + 1)))?.isDirectory() === false);
}

function pruneExtraTargetEntries(
  targetDir: string,
  currentRootEntries: readonly string[],
  previouslyManagedRootEntries: readonly string[] | undefined,
  skipNames: ReadonlySet<string>,
  namedDirectories: Readonly<Record<string, NamedDirectoryCopyRule>>,
  only?: (entry: string) => boolean,
): void {
  // Compared exactly: case-folding would spare a stale `Old.md` next to `old.md` on a case-sensitive disk.
  const current = new Set(currentRootEntries);
  let currentIdentities: ReadonlySet<string> | undefined;
  const identitiesOfCurrent = () =>
    (currentIdentities ??= new Set(
      [...current].flatMap((entry) => {
        const identity = managedRootIdentity(targetDir, entry);
        return identity ? [identity] : [];
      }),
    ));

  const emptiedParents = new Set<string>();
  for (const targetEntry of previouslyManagedRootEntries ?? []) {
    const rootName = targetEntry.split("/")[0]!;
    if (current.has(targetEntry) || hasName(skipNames, rootName) || findNamedDirectory(namedDirectories, rootName)) {
      continue;
    }
    if (only && !only(targetEntry)) continue;

    const identity = managedRootIdentity(targetDir, targetEntry);
    if (identity && identitiesOfCurrent().has(identity)) continue;

    if (!removeManagedRootEntry(targetDir, targetEntry)) continue;
    const parts = targetEntry.split("/");
    for (let depth = parts.length - 1; depth > 0; depth -= 1) emptiedParents.add(parts.slice(0, depth).join("/"));
  }

  // Deepest first: a directory only becomes empty once the subdirectories under it are gone.
  for (const parent of [...emptiedParents].sort((left, right) => right.split("/").length - left.split("/").length)) {
    if (only && !only(parent)) continue;
    removeManagedRootEntry(targetDir, parent);
  }
}

// Recorded paths skip the containment check in `validateManagedDestinations`, so a symlinked parent stops the walk.
function removeManagedRootEntry(targetDir: string, relativePath: string): boolean {
  const parts = relativePath.split("/");
  let candidate = targetDir;
  for (const part of parts.slice(0, -1)) {
    candidate = join(candidate, part);
    if (!isRealDirectory(candidate)) return false;
  }

  candidate = join(candidate, parts[parts.length - 1]!);
  const stats = statsOf(candidate);
  if (!stats) return false;
  return stats.isDirectory() ? removeEmptyDirectory(candidate) : unlinkManagedEntry(candidate);
}

// `rmdirSync` on purpose: it refuses a non-empty directory, so files the user put there survive.
function removeEmptyDirectory(dirPath: string): boolean {
  try {
    rmdirSync(dirPath);
    return true;
  } catch (error) {
    // EEXIST rather than ENOTEMPTY on some platforms; both mean the directory still has content.
    if (isErrnoIn(error, MISSING_PATH_CODES) || isErrnoIn(error, NOT_EMPTY_CODES)) return false;
    throw new InstallError(`Failed to remove directory: ${dirPath}`, error);
  }
}

// `unlinkSync` on purpose: it removes a link, never its target, and refuses a directory.
export function unlinkManagedEntry(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (error) {
    if (isErrnoIn(error, MISSING_PATH_CODES)) return false;
    throw new InstallError(`Failed to remove path: ${path}`, error);
  }
}

// Undefined when any component is a symlink: a link shares its target's realpath but is a separate entry.
function managedRootIdentity(targetDir: string, relativePath: string): string | undefined {
  const parts = relativePath.split("/");
  let candidate = targetDir;
  for (const part of parts.slice(0, -1)) {
    candidate = join(candidate, part);
    if (!isRealDirectory(candidate)) return undefined;
  }

  candidate = join(candidate, parts[parts.length - 1]!);
  return statsOf(candidate)?.isSymbolicLink() ? undefined : filesystemIdentity(candidate);
}

const MISSING_PATH_CODES: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR"]);

const NOT_EMPTY_CODES: ReadonlySet<string> = new Set(["ENOTEMPTY", "EEXIST"]);

const EXISTS_CODES: ReadonlySet<string> = new Set(["EEXIST", "ERR_FS_CP_EEXIST"]);

// Only a missing path counts as gone: swallowing other errors would drop a live file from the manifest.
function statsOf(path: string): Stats | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if (isErrnoIn(error, MISSING_PATH_CODES)) return undefined;
    throw new InstallError(`Failed to inspect managed path: ${path}`, error);
  }
}

function isErrnoIn(error: unknown, codes: ReadonlySet<string>): boolean {
  return error instanceof Error && "code" in error && typeof error.code === "string" && codes.has(error.code);
}

// `lstat`, so a symlink to a directory is never descended into.
function isRealDirectory(path: string): boolean {
  return statsOf(path)?.isDirectory() ?? false;
}

// Undefined also means "cannot tell"; safe only because both callers abort on an inspection failure.
export function filesystemIdentity(path: string): string | undefined {
  if (!existsSync(path)) return;
  try {
    const identity = realpathSync.native(path);
    return process.platform === "win32" ? identity.toLowerCase() : identity;
  } catch {
    return;
  }
}

// Not a recursive `cpSync`, which would write through symlinks already in the destination.
function copyIntoTarget(
  sourcePath: string,
  targetPath: string,
  onUnsupportedEntry?: (path: string) => void,
  onLeafWritten?: (path: string) => void,
): void {
  const sourceStats = statsOf(sourcePath);
  if (sourceStats?.isDirectory()) {
    const created = !isRealDirectory(targetPath);
    if (created) {
      removePath(targetPath);
      createDirectoryExclusively(targetPath);
    }
    for (const entry of readDirectoryEntries(sourcePath)) {
      copyIntoTarget(join(sourcePath, entry), join(targetPath, entry), onUnsupportedEntry, onLeafWritten);
    }
    // After the contents: a read-only source mode would block filling the copy.
    if (created) applyMode(targetPath, sourceStats.mode);
    return;
  }

  if (onUnsupportedEntry && sourceStats && !sourceStats.isFile() && !sourceStats.isSymbolicLink()) {
    onUnsupportedEntry(sourcePath);
    return;
  }

  removeForReplacement(targetPath);
  copyLeaf(sourcePath, targetPath, onLeafWritten);
}

// Never recursive: a directory the sweep left non-empty holds files no install recorded as its own.
function removeForReplacement(targetPath: string): void {
  const stats = statsOf(targetPath);
  if (!stats) return;
  if (!stats.isDirectory()) {
    unlinkManagedEntry(targetPath);
    return;
  }
  if (removeEmptyDirectory(targetPath)) return;
  throw new InstallError(
    `Cannot install the generated file at ${targetPath}: a directory is already there and is not empty. Move or remove it, then run the install again.`,
  );
}

// The exclusive create is the check: with an `lstat` first, two runs could claim the same backup name.
export function copyToNewPath(
  sourcePath: string,
  targetPath: string,
  onUnsupportedEntry?: (path: string) => void,
): boolean {
  const sourceStats = statsOf(sourcePath);
  if (sourceStats?.isDirectory()) {
    if (!reserveDirectory(targetPath)) return false;
    for (const entry of readDirectoryEntries(sourcePath)) {
      copyIntoTarget(join(sourcePath, entry), join(targetPath, entry), onUnsupportedEntry);
    }
    applyMode(targetPath, sourceStats.mode);
    return true;
  }

  if (sourceStats?.isFile()) return copyFileToNewPath(sourcePath, targetPath);

  if (sourceStats?.isSymbolicLink()) return copySymlinkToNewPath(sourcePath, targetPath);

  // A FIFO or socket: `cpSync` refuses these too, so this always ends in the error below.
  try {
    cpSync(sourcePath, targetPath, { recursive: true, force: false, errorOnExist: true });
    return true;
  } catch (error) {
    if (isErrnoIn(error, EXISTS_CODES)) return false;
    throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}`, error);
  }
}

// Not `cpSync`: it silently replaces an existing symlink and rewrites relative link text to an absolute path.
function copySymlinkToNewPath(sourcePath: string, targetPath: string): boolean {
  try {
    symlinkSync(readlinkSync(sourcePath), targetPath);
    return true;
  } catch (error) {
    if (isErrnoIn(error, EXISTS_CODES)) return false;
    throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}`, error);
  }
}

// Owner-only until filled: at the umask default, a private directory's children would be readable meanwhile.
function reserveDirectory(dirPath: string): boolean {
  try {
    mkdirSync(dirPath, 0o700);
    return true;
  } catch (error) {
    if (isErrnoIn(error, EXISTS_CODES)) return false;
    throw new InstallError(`Failed to create directory: ${dirPath}`, error);
  }
}

function copyFileToNewPath(sourcePath: string, targetPath: string): boolean {
  try {
    copyFileSync(sourcePath, targetPath, constants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    if (isErrnoIn(error, EXISTS_CODES)) return false;
    throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}`, error);
  }
}

function replaceWithSource(
  sourcePath: string,
  targetPath: string,
  onWritten?: (path: string) => void,
  onReplaced?: (path: string) => void,
): void {
  if (onReplaced && statsOf(targetPath)) onReplaced(targetPath);
  removePath(targetPath);
  const sourceStats = statsOf(sourcePath);
  if (!sourceStats?.isDirectory()) {
    copyLeaf(sourcePath, targetPath, onWritten);
    return;
  }
  createDirectoryExclusively(targetPath);
  onWritten?.(targetPath);
  copyIntoTarget(sourcePath, targetPath);
  applyMode(targetPath, sourceStats.mode);
}

// Not `recursive`: EEXIST means something, maybe a symlink, arrived after the removal.
function createDirectoryExclusively(dirPath: string): void {
  try {
    mkdirSync(dirPath);
  } catch (error) {
    throw new InstallError(`Failed to create directory: ${dirPath}`, error);
  }
}

function copyLeaf(sourcePath: string, targetPath: string, onWritten?: (path: string) => void): void {
  const sourceStats = statsOf(sourcePath);
  if (sourceStats?.isSymbolicLink()) {
    if (!copySymlinkToNewPath(sourcePath, targetPath)) {
      throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}: destination exists`);
    }
    onWritten?.(targetPath);
    return;
  }
  if (!sourceStats?.isFile()) {
    copyPath(sourcePath, targetPath);
    onWritten?.(targetPath);
    return;
  }

  try {
    if (!onWritten) {
      copyFileSync(sourcePath, targetPath, constants.COPYFILE_EXCL);
      return;
    }
    const source = openSync(sourcePath, "r");
    try {
      const target = openSync(targetPath, "wx", sourceStats.mode & 0o7777);
      try {
        onWritten(targetPath);
        const buffer = Buffer.allocUnsafe(64 * 1024);
        let length: number;
        while ((length = readSync(source, buffer, 0, buffer.length, null)) > 0) {
          let offset = 0;
          while (offset < length) offset += writeSync(target, buffer, offset, length - offset);
        }
        fchmodSync(target, sourceStats.mode & 0o7777);
      } finally {
        closeSync(target);
      }
    } finally {
      closeSync(source);
    }
  } catch (error) {
    throw new InstallError(`Failed to copy ${sourcePath} -> ${targetPath}`, error);
  }
}

// Through a handle: `chmodSync` would follow a symlink swapped in after the contents were written.
function applyMode(path: string, mode: number): void {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const directoryOnly = constants.O_DIRECTORY ?? 0;
  try {
    if (!noFollow || !directoryOnly) {
      chmodSync(path, mode & 0o7777);
      return;
    }

    const handle = openSync(path, constants.O_RDONLY | directoryOnly | noFollow);
    try {
      fchmodSync(handle, mode & 0o7777);
    } finally {
      closeSync(handle);
    }
  } catch (error) {
    throw new InstallError(`Failed to set permissions on: ${path}`, error);
  }
}

// Not `ensureDir`: `mkdir -p` accepts a symlink already sitting at the path.
function ensureManagedDirectory(dirPath: string): void {
  const stats = statsOf(dirPath);
  if (!stats) {
    createDirectoryExclusively(dirPath);
    return;
  }
  if (stats.isDirectory()) return;
  if (stats.isSymbolicLink()) {
    throw new InstallError(`Refusing to install through a symbolic link: ${dirPath}`);
  }
  throw new InstallError(`Cannot install into ${dirPath}: it exists and is not a directory`);
}

function hasName(names: ReadonlySet<string>, candidate: string): boolean {
  const normalized = candidate.toLowerCase();
  return [...names].some((name) => name.toLowerCase() === normalized);
}

function findNamedDirectory(
  directories: Readonly<Record<string, NamedDirectoryCopyRule>>,
  candidate: string,
): NamedDirectoryCopyRule | undefined {
  const normalized = candidate.toLowerCase();
  const key = Object.keys(directories).find((name) => name.toLowerCase() === normalized);
  return key ? directories[key] : undefined;
}

function copyNamedDirectory(
  sourceDir: string,
  targetDir: string,
  rule: NamedDirectoryCopyRule,
  logger?: Logger,
  onWritten?: (path: string) => void,
  onReplaced?: (path: string) => void,
): void {
  ensureManagedDirectory(targetDir);
  if (rule.alternateRelativeDirs && rule.alternateRelativeDirs.length > 0) {
    copyNestedNamedDirectory(sourceDir, targetDir, rule, logger, onWritten, onReplaced);
    return;
  }

  const entries = readDirectoryEntries(sourceDir);
  for (const entry of entries) {
    const sourcePath = join(sourceDir, entry);
    const targetPath = join(targetDir, entry);
    replaceWithSource(sourcePath, targetPath, onWritten, onReplaced);
    logger?.dim(`  ${entry}`);
  }
}

function copyNestedNamedDirectory(
  sourceDir: string,
  targetDir: string,
  rule: NamedDirectoryCopyRule,
  logger?: Logger,
  onWritten?: (path: string) => void,
  onReplaced?: (path: string) => void,
): void {
  for (const relativeDir of rule.alternateRelativeDirs ?? []) {
    const sourceNestedDir = join(sourceDir, relativeDir);
    if (!existsSync(sourceNestedDir)) {
      continue;
    }

    const targetNestedDir = join(targetDir, relativeDir);
    ensureManagedDirectory(targetNestedDir);
    for (const entry of readDirectoryEntries(sourceNestedDir)) {
      const sourcePath = join(sourceNestedDir, entry);
      const targetPath = join(targetNestedDir, entry);
      replaceWithSource(sourcePath, targetPath, onWritten, onReplaced);
      logger?.dim(`  ${relativeDir}/${entry}`);
    }
  }
}

export const __test = {
  copyLeaf,
  unlinkManagedEntry,
  reserveDirectory,
};

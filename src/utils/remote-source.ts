import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative } from "node:path";

import type { Logger } from "../build.js";
import { REMOTE_CLONE_DIRNAME_PREFIX } from "../config.js";
import { formatCommandFailure, runCommand, runSkillCommand } from "../install/runner.js";
import { PresetMetaSchema } from "../schema.js";
import { commandExists } from "./command.js";
import { loadConfigFile } from "./config-loader.js";
import { hasControlChars, hasUnredactableCredential, redactUserinfo, sanitizeLogText } from "./redact.js";

export interface RemoteSource {
  readonly dir: string;
  readonly url: string;
  readonly name: string;
  readonly cleanup: () => void;
}

export interface ParsedRepoUrl {
  readonly cloneUrl: string;
  readonly ref?: string;
  readonly subdir?: string;
}

const WEB_URL_HOSTS = new Set(["github.com", "gitlab.com"]);
const SCP_LIKE = /^[^/\\:]+@[^/\\:]+:/u;
const REMOTE_PROTOCOL = /^(?:https?|ssh|git):\/\//iu;
const REJECTED_PROTOCOL = /^(?:http|git):\/\//iu;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/iu;
const GITHUB_SLUG = /^(?:https:\/\/github\.com\/|git@github\.com:)([^/]+)\/([^/]+?)(?:\.git)?\/?$/iu;
const CLONE_TIMEOUT_MS = 60_000;

// `http://` and `git://` match so `parseRepoUrl` can reject them; `new URL()` would accept `C:\presets`.
export function isRemoteSource(value: string): boolean {
  const trimmed = value.trim();
  return REMOTE_PROTOCOL.test(trimmed) || SCP_LIKE.test(trimmed);
}

export function parseRepoUrl(url: string): ParsedRepoUrl {
  const trimmed = url.trim();
  if (hasUnredactableCredential(trimmed)) {
    // Echo nothing: the URL may hold a password that redaction cannot find.
    throw new Error(
      "A remote source URL must have a plain host with no whitespace before the path, " +
        "and any `@` in the path must be percent-encoded as %40. " +
        "The URL is not shown here because it may contain a password.",
    );
  }
  if (REJECTED_PROTOCOL.test(trimmed)) {
    throw new Error(`Remote sources must use HTTPS or SSH: ${redactUserinfo(trimmed)}`);
  }

  const hashIndex = trimmed.indexOf("#");
  const base = hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed;
  // An explicit `#<ref>` wins over the path's ref: it is how to name a branch that contains `/`.
  const web = parseWebUrl(base);
  const ref = hashIndex >= 0 ? trimmed.slice(hashIndex + 1) || undefined : web?.ref;
  return withCheckedRef({ ...(web ?? { cloneUrl: base }), ref });
}

export async function fetchRemoteSource(
  url: string,
  options: { signal?: AbortSignal; logger?: Logger } = {},
): Promise<RemoteSource> {
  const { cloneUrl, ref, subdir } = parseRepoUrl(url);
  const safeUrl = redactUserinfo(url);
  if (!commandExists("git", runCommand)) {
    throw new Error(
      "git is required for remote sources — install git, or clone the repo manually and use `--source <path>`.",
    );
  }

  const tempRoot = mkdtempSync(join(tmpdir(), REMOTE_CLONE_DIRNAME_PREFIX));
  // Must not throw: callers run several cleanups. Windows holds pack files open briefly, hence the retries.
  const cleanup = () => {
    try {
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch {}
  };
  try {
    const repoDir = join(tempRoot, "repo");
    const cloneFlags = ["--depth", "1", "--single-branch", ...(ref ? ["--branch", ref] : [])];
    // `AbortSignal.any` is Node >= 20.3 - see `engines.node`.
    const signal = options.signal
      ? AbortSignal.any([options.signal, AbortSignal.timeout(CLONE_TIMEOUT_MS)])
      : AbortSignal.timeout(CLONE_TIMEOUT_MS);

    options.logger?.info(`Cloning ${safeUrl}...`);
    // `--` so a URL beginning with `-` can never reach git in option position.
    let result = await runGit("git", ["clone", ...cloneFlags, "--", cloneUrl, repoDir], signal);

    // An aborted clone looks like a failed one; a retry would start a clone the user cancelled.
    const slug = result.status === 0 || signal.aborted ? undefined : GITHUB_SLUG.exec(cloneUrl);
    if (slug && commandExists("gh", runCommand)) {
      // `gh` carries the user's GitHub token; retry once on any failure rather than sniffing stderr.
      rmSync(repoDir, { recursive: true, force: true });
      result = await runGit("gh", ["repo", "clone", `${slug[1]}/${slug[2]}`, repoDir, "--", ...cloneFlags], signal);
    }
    if (result.status !== 0) {
      throw new Error(`Failed to clone ${safeUrl}: ${redactUserinfo(formatCommandFailure(result))}`);
    }

    // Before descending: the subdirectory root itself can be a symlink out of the clone.
    rejectSymlinks(repoDir);
    const dir = subdir ? join(repoDir, ...subdir.split("/")) : repoDir;
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error(`Subdirectory not found in ${safeUrl}: ${subdir}`);
    }

    return { dir, url: safeUrl, name: deriveName(dir, repoDir, cloneUrl), cleanup };
  } catch (error) {
    cleanup();
    // No `cause`: a failed launch reports the raw argv, credentials included.
    throw error instanceof Error ? new Error(redactUserinfo(error.message)) : error;
  }
}

function runGit(command: string, args: readonly string[], signal: AbortSignal) {
  return runSkillCommand(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    // `GIT_TERMINAL_PROMPT` does not cover ssh, and a prompt would hang the CLI.
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "",
      GIT_SSH_COMMAND: batchModeSshCommand(process.env.GIT_SSH_COMMAND),
    },
    signal,
    // With SIGTERM, git may ignore the signal and outlive the timeout.
    killSignal: "SIGKILL",
  });
}

// ssh takes the first value of an option, so ours must precede an inherited `BatchMode=no`.
function batchModeSshCommand(inherited: string | undefined): string {
  const [, program = "ssh", rest = ""] = /^\s*("[^"]*"|\S+)?\s*([\s\S]*)$/u.exec(inherited?.trim() ?? "") ?? [];
  return [program, "-o", "BatchMode=yes", rest].join(" ").trimEnd();
}

function parseWebUrl(url: string): ParsedRepoUrl | undefined {
  if (!/^https:\/\//iu.test(url)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (!WEB_URL_HOSTS.has(parsed.hostname.toLowerCase())) return undefined;

  // Split on GitLab's `/-/` first: a subgroup may itself be called `tree`.
  const gitlabIndex = parsed.pathname.indexOf("/-/tree/");
  const [namespace, rest] =
    gitlabIndex >= 0
      ? [parsed.pathname.slice(1, gitlabIndex), parsed.pathname.slice(gitlabIndex + "/-/tree/".length)]
      : (/^\/([^/]+\/[^/]+)\/tree\/(.+)$/u.exec(parsed.pathname)?.slice(1) ?? []);
  if (!namespace || !rest) return undefined;

  const [ref, ...subdirSegments] = rest
    .split("/")
    .filter((segment) => segment.length > 0)
    .map(decodeSegment);
  return {
    // `URL.origin` drops userinfo, which a private-repo clone needs; rebuild the authority by hand.
    cloneUrl: `${parsed.protocol}//${authority(parsed)}/${namespace}`,
    ref,
    subdir: subdirSegments.length > 0 ? checkSubdir(subdirSegments) : undefined,
  };
}

function authority(parsed: URL): string {
  const userinfo = parsed.username ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@` : "";
  return `${userinfo}${parsed.host}`;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

// Decoding can turn `..%2F..` into a path that escapes the clone.
function checkSubdir(segments: readonly string[]): string {
  for (const segment of segments) {
    rejectControlChars(segment, "subdirectory");
    if (segment === "." || segment === ".." || /[/\\:]/u.test(segment)) {
      throw new Error(`Remote source subdirectory must stay inside the repository: ${segments.join("/")}`);
    }
  }
  return segments.join("/");
}

function rejectControlChars(value: string, label: string): void {
  if (hasControlChars(value)) {
    throw new Error(`Remote source ${label} must not contain control characters, percent-encoded or not.`);
  }
}

function withCheckedRef(parsed: ParsedRepoUrl): ParsedRepoUrl {
  if (parsed.ref) rejectControlChars(parsed.ref, "ref");
  if (parsed.ref && COMMIT_SHA.test(parsed.ref)) {
    throw new Error(`Remote source refs must be a branch or a tag, not a commit SHA: ${parsed.ref}`);
  }
  return parsed;
}

// A committed symlink can point outside the clone, and later reads would follow it.
function rejectSymlinks(dir: string, root: string = dir): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(`Remote source contains a symlink, which is not allowed: ${relative(root, full) || entry.name}`);
    }
    if (entry.isDirectory()) rejectSymlinks(full, root);
  }
}

// Sanitized on entry: this name is logged long before the trust gate runs.
function deriveName(dir: string, repoDir: string, cloneUrl: string): string {
  const raw = loadConfigFile(dir, "preset");
  const meta = raw != null ? PresetMetaSchema.safeParse(raw) : null;
  if (meta?.success && meta.data.name) return sanitizeLogText(meta.data.name);
  if (dir !== repoDir) return sanitizeLogText(basename(dir));

  const path = cloneUrl.replace(/\/+$/u, "").replace(/\.git$/iu, "");
  return sanitizeLogText(path.split(/[/:]/u).pop() || path);
}

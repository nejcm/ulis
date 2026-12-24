import { readFileSync } from "node:fs";

import { Bumper } from "conventional-recommended-bump";

type ParsedCommit = {
  readonly notes: readonly unknown[];
  readonly type?: string;
};

function recommendBump(commits: ParsedCommit[]): { level: 0 | 1 | 2; reason: string } | undefined {
  let level: 0 | 1 | 2 | undefined;
  let breakings = 0;
  let features = 0;

  for (const commit of commits) {
    if (commit.notes.length > 0) {
      breakings += commit.notes.length;
      level = 0;
      continue;
    }

    if (commit.type === "feat" || commit.type === "feature") {
      features++;
      level = level === 0 ? 0 : 1;
    } else if (["fix", "perf", "revert", "chore", "refactor"].includes(commit.type ?? "")) {
      level ??= 2;
    }
  }

  if (level === undefined) return undefined;

  const breakingLabel = breakings === 1 ? "BREAKING CHANGE" : "BREAKING CHANGES";
  return {
    level,
    reason: `There are ${breakings} ${breakingLabel} and ${features} features`,
  };
}

const inActions = Boolean(process.env.GITHUB_ACTIONS);

function succeeds(...cmd: string[]): boolean {
  return Bun.spawnSync(cmd, { stdio: ["inherit", "inherit", "inherit"] }).exitCode === 0;
}

function run(...cmd: string[]): void {
  if (!succeeds(...cmd)) throw new Error(`\`${cmd.join(" ")}\` failed`);
}

function read(...cmd: string[]): string {
  const { exitCode, stdout } = Bun.spawnSync(cmd, { stdio: ["ignore", "pipe", "inherit"] });
  if (exitCode !== 0) throw new Error(`\`${cmd.join(" ")}\` failed`);
  return stdout.toString().trim();
}

function readPackage(): { name: string; version: string } {
  return JSON.parse(readFileSync("package.json", "utf8")) as { name: string; version: string };
}

function assertClean(): void {
  if (read("git", "status", "--porcelain") !== "") throw new Error("The working tree is not clean.");
}

function assertReady(): void {
  if (!["main", "master"].includes(read("git", "branch", "--show-current"))) {
    throw new Error("Releases run from main or master.");
  }
  assertClean();
  run("git", "fetch", "--tags");
  if (read("git", "rev-list", "--count", "HEAD..@{upstream}") !== "0") {
    throw new Error("The remote branch has commits that are missing here.");
  }
}

/** A release commit can sit on a merge that was never pushed either, so its parent need not be on this branch. */
function isReleaseOfThisBranch(tag: string): boolean {
  const range = `HEAD..${tag}^`;
  return read("git", "rev-list", "--no-merges", "--invert-grep", "--grep=^chore(release): ", range) === "";
}

/** Merges the last release when its commit could not be pushed and only its tag was, so the next bump starts from it. */
function adoptUnmergedRelease(): boolean {
  const { version } = readPackage();
  const tag = read("git", "tag", "--no-merged", "HEAD", "--sort=-version:refname", "--list", "v[0-9]*")
    .split("\n")
    // This script never makes prereleases, so those belong to another branch.
    .filter((name) => /^v\d+\.\d+\.\d+$/.test(name) && Bun.semver.order(name.slice(1), version) > 0)
    .find(isReleaseOfThisBranch);
  if (!tag) return false;

  const before = read("git", "rev-parse", "HEAD");
  const merged = succeeds("git", "merge", "--no-edit", tag);
  if (merged && read("git", "diff", '-I"version":', before, "HEAD") === "") return true;
  run("git", "reset", "--hard", before);
  throw new Error(`${tag} is newer than this branch and does not merge as a plain version bump. Merge it by hand.`);
}

/** npm can report a failure after accepting the upload. Only an identical tarball counts as this release. */
function isPublished(): boolean {
  const { name, version } = readPackage();
  const view = Bun.spawnSync(["npm", "view", `${name}@${version}`, "dist.integrity"], { stderr: "ignore" });
  const published = view.stdout.toString().trim();
  if (view.exitCode !== 0 || published === "") return false;

  // The failed publish already built the files; running prepack again would write its output into the JSON.
  const packed = JSON.parse(read("npm", "pack", "--dry-run", "--ignore-scripts", "--json")) as Record<
    string,
    { integrity: string }
  >;
  if (Object.values(packed)[0]?.integrity === published) return true;
  throw new Error(
    `${name}@${version} is already on npm with different contents. ` +
      `Commit "version": "${version}" in package.json, then release again to get the next version.`,
  );
}

function publish(type: string): void {
  if (!Bun.semver.satisfies(read("npm", "--version"), ">=9.5.0")) {
    throw new Error("npm 9.5 or later is needed: older versions skip provenance without an error.");
  }
  run("npm", "ping");
  // In Actions npm may authenticate through OIDC, which only works for the publish itself.
  if (!inActions) run("npm", "whoami");
  run(process.execPath, "install", "--frozen-lockfile");
  assertClean();

  const before = read("git", "rev-parse", "HEAD");
  let tag: string | undefined;
  try {
    run("npm", "version", type, "--message", "chore(release): %s");
    tag = `v${readPackage().version}`;
    // npm can only sign provenance on a supported CI provider.
    if (!succeeds("npm", "publish", ...(inActions ? ["--provenance"] : [])) && !isPublished()) {
      throw new Error("npm publish failed. Run the release again, also if npm did accept the upload.");
    }
  } catch (error) {
    console.error("Nothing was pushed; undoing the local version commit and tag.");
    if (tag) run("git", "tag", "--delete", tag);
    run("git", "reset", "--hard", before);
    throw error;
  }

  // The tag goes first: it is what adoptUnmergedRelease finds if the branch push is rejected.
  if (!succeeds("git", "push", "origin", tag)) {
    throw new Error(`${tag} is published but not pushed. Re-run the CI job, or locally run git push --follow-tags.`);
  }
}

function pushBranch(): void {
  if (succeeds("git", "push")) return;
  const message = "The branch moved or is protected, so it lacks the release commit. The next release merges the tag.";
  console.warn(`${inActions ? "::warning::" : ""}${message}`);
}

function confirmRelease(type: string, before: string): boolean {
  if (process.env.CI) return true;
  // Ctrl-C at the prompt ends the process at once, so an adopted release must not be merged while it waits.
  run("git", "reset", "--keep", before);
  if (!confirm(`Publish a ${type} release to npm?`)) return false;
  assertClean();
  adoptUnmergedRelease();
  return true;
}

try {
  assertReady();
  const before = read("git", "rev-parse", "HEAD");
  const adopted = adoptUnmergedRelease();
  const recommendation = await new Bumper().loadPreset("conventionalcommits").bump(recommendBump);

  if (!("releaseType" in recommendation)) {
    console.log("No release-worthy Conventional Commits found; skipping publish.");
    if (adopted) pushBranch();
  } else if (confirmRelease(recommendation.releaseType, before)) {
    publish(recommendation.releaseType);
    pushBranch();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

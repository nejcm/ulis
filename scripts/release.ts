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

function run(...cmd: string[]): void {
  const { exitCode } = Bun.spawnSync(cmd, { stdio: ["inherit", "inherit", "inherit"] });
  if (exitCode !== 0) throw new Error(`\`${cmd.join(" ")}\` failed`);
}

function read(...cmd: string[]): string {
  const { exitCode, stdout } = Bun.spawnSync(cmd, { stdio: ["ignore", "pipe", "inherit"] });
  if (exitCode !== 0) throw new Error(`\`${cmd.join(" ")}\` failed`);
  return stdout.toString().trim();
}

function assertClean(): void {
  if (read("git", "status", "--porcelain") !== "") throw new Error("The working tree is not clean.");
}

function push(): void {
  const { exitCode, stderr } = Bun.spawnSync(["git", "push", "--follow-tags"], {
    stdio: ["inherit", "inherit", "pipe"],
  });
  process.stderr.write(stderr);
  if (exitCode === 0) return;
  if (!stderr.includes("GH006")) throw new Error("The package is published, but pushing the commit and tag failed.");
  console.warn("The branch is protected: pushing only the tag. Push the release commit through a pull request.");
  run("git", "push", "--tags");
}

function release(type: string): void {
  if (!["main", "master"].includes(read("git", "branch", "--show-current"))) {
    throw new Error("Releases run from main or master.");
  }
  assertClean();
  run("git", "fetch");
  if (read("git", "rev-list", "--count", "HEAD..@{upstream}") !== "0") {
    throw new Error("The remote branch has commits that are missing here.");
  }
  run(process.execPath, "install", "--frozen-lockfile");
  assertClean();

  const before = read("git", "rev-parse", "HEAD");
  let tag: string | undefined;
  try {
    run("npm", "version", type, "--message", "chore(release): %s");
    tag = `v${(JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version}`;
    // npm can only sign provenance on a supported CI provider.
    run("npm", "publish", ...(process.env.GITHUB_ACTIONS ? ["--provenance"] : []));
  } catch (error) {
    console.error("Nothing was pushed; undoing the local version commit and tag.");
    if (tag) run("git", "tag", "--delete", tag);
    run("git", "reset", "--hard", before);
    throw error;
  }
  push();
}

const recommendation = await new Bumper().loadPreset("conventionalcommits").bump(recommendBump);

if (!("releaseType" in recommendation)) {
  console.log("No release-worthy Conventional Commits found; skipping publish.");
} else if (process.env.CI || confirm(`Publish a ${recommendation.releaseType} release to npm?`)) {
  try {
    release(recommendation.releaseType);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}

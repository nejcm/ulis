import { afterEach, beforeEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { parse } from "yaml";

const script = join(import.meta.dirname, "..", "scripts", "release.ts");
const npm = Bun.which("npm");
setDefaultTimeout(30_000);

// `version` and `pack` are real; the registry is a folder holding one integrity file per version.
const fakeNpm = (dir: string) => `#!/bin/sh
echo "$@" >> "${dir}/npm.log"
case "$1" in
  ping) exit "\${PING_EXIT:-0}" ;;
  whoami) exit "\${WHOAMI_EXIT:-0}" ;;
  view) [ -z "$VIEW_DOWN" ] && cat "${dir}/registry/$2" 2>/dev/null; exit 0 ;;
  publish)
    id=$(node -p 'const p = require("./package.json"); p.name + "@" + p.version')
    [ -e "${dir}/registry/$id" ] || [ "$PUBLISH" = rejected ] && exit 1
    "${npm}" pack --dry-run --json | sed -n 's/.*"integrity": "\\(.*\\)".*/\\1/p' > "${dir}/registry/$id"
    [ -n "$MOVE_MASTER" ] && git -C "${dir}/other" commit -q --allow-empty -m "$MOVE_MASTER" && git -C "${dir}/other" push -q
    [ "$PUBLISH" != lost ] ;;
  *) exec "${npm}" "$@" ;;
esac
`;

describe.skipIf(process.platform === "win32" || !npm)("release script", () => {
  let dir: string;
  let repo: string;
  let remote: string;
  let env: Record<string, string>;

  function sh(cmd: string[], cwd = repo, extra: Record<string, string> = {}, input = "") {
    const result = Bun.spawnSync(cmd, {
      cwd,
      env: { ...env, ...extra },
      stdin: Buffer.from(input),
      stdout: "pipe",
      stderr: "pipe",
    });
    return { code: result.exitCode, out: `${result.stdout}${result.stderr}`.trim() };
  }
  function git(...args: string[]): string {
    const { code, out } = sh(["git", ...args]);
    if (code !== 0) throw new Error(out);
    return out;
  }
  const commit = (message: string) => git("commit", "--allow-empty", "-m", message);
  /** Pushes, then releases from a fresh clone like a CI run does. */
  function pushAndRelease(message?: string) {
    if (message) commit(message);
    git("push");
    return nextRun();
  }
  function nextRun(extra: Record<string, string> = {}) {
    rmSync(join(dir, "npm.log"), { force: true });
    rmSync(repo, { recursive: true, force: true });
    sh(["git", "clone", "-q", remote, repo], dir);
    return sh([process.execPath, script], repo, extra);
  }
  const npmCalls = () => (existsSync(join(dir, "npm.log")) ? readFileSync(join(dir, "npm.log"), "utf8") : "");
  const published = () =>
    sh(["ls", join(dir, "registry")])
      .out.split("\n")
      .filter(Boolean);
  const onMaster = (ref: string) =>
    sh(["git", "--git-dir", remote, "merge-base", "--is-ancestor", ref, "master"]).code === 0;
  const masterVersion = () =>
    (JSON.parse(sh(["git", "--git-dir", remote, "show", "master:package.json"]).out) as { version: string }).version;
  const remoteTags = () => sh(["git", "--git-dir", remote, "tag"]).out.split("\n");
  const hook = (name: string, body: string) =>
    writeFileSync(join(remote, "hooks", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ulis-release-"));
    repo = join(dir, "repo");
    remote = join(dir, "remote.git");
    for (const name of ["bin", "registry", "repo"]) mkdirSync(join(dir, name));
    writeFileSync(join(dir, "bin", "npm"), fakeNpm(dir), { mode: 0o755 });
    env = {
      PATH: [join(dir, "bin"), process.env.PATH].join(delimiter),
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@example.invalid",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@example.invalid",
      CI: "true",
      GITHUB_ACTIONS: "true",
    };
    sh(["git", "init", "--bare", "-b", "master", remote], dir);
    git("init", "-b", "master");
    const manifest = { name: "fixture", version: "1.0.0", private: true, files: ["code.js"] };
    writeFileSync(join(repo, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(repo, "code.js"), "1\n");
    git("add", ".");
    commit("chore(release): 1.0.0");
    git("tag", "v1.0.0");
    git("remote", "add", "origin", remote);
    git("push", "-u", "origin", "master", "--tags");
    sh(["git", "clone", "-q", remote, join(dir, "other")], dir);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("versions, publishes with provenance and pushes; a second run does nothing", () => {
    expect(pushAndRelease("fix: a").code).toBe(0);
    expect(npmCalls()).toContain("version patch --message chore(release): %s\npublish --provenance\n");
    expect(git("log", "-1", "--format=%s")).toBe("chore(release): 1.0.1");
    expect(onMaster("v1.0.1")).toBe(true);

    expect(nextRun()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
    expect(npmCalls()).toBe("");
  });

  it("does nothing without a release-worthy commit", () => {
    expect(pushAndRelease("docs: a")).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
    expect(npmCalls()).toBe("");
  });

  it("undoes the version commit and tag when publishing fails, and the next run releases", () => {
    env.PUBLISH = "rejected";
    commit("feat: a");
    const head = git("rev-parse", "HEAD");
    expect(pushAndRelease().code).toBe(1);
    expect(npmCalls()).toContain("publish");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("status", "--porcelain")).toBe("");
    expect(git("tag")).toBe("v1.0.0");
    expect(remoteTags()).toEqual(["v1.0.0"]);

    expect(nextRun({ PUBLISH: "" }).code).toBe(0);
    expect(onMaster("v1.1.0")).toBe(true);
  });

  it("carries on when npm reports a failure for an upload it accepted", () => {
    env.PUBLISH = "lost";
    expect(pushAndRelease("fix: a").code).toBe(0);
    expect(onMaster("v1.0.1")).toBe(true);
  });

  it("recovers on the next run when an accepted upload could not be confirmed", () => {
    env.PUBLISH = "lost";
    commit("fix: a");
    git("push");
    expect(nextRun({ VIEW_DOWN: "1" }).code).toBe(1);
    expect(remoteTags()).toEqual(["v1.0.0"]);

    expect(nextRun().code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1"]);
    expect(onMaster("v1.0.1")).toBe(true);
  });

  it("refuses a version published from different code until package.json moves past it", () => {
    writeFileSync(join(dir, "registry", "fixture@1.0.1"), "sha512-other\n");
    expect(pushAndRelease("fix: a")).toMatchObject({ code: 1, out: expect.stringContaining("different contents") });
    expect(remoteTags()).toEqual(["v1.0.0"]);

    writeFileSync(
      join(repo, "package.json"),
      readFileSync(join(repo, "package.json"), "utf8").replace("1.0.0", "1.0.1"),
    );
    git("add", ".");
    expect(pushAndRelease("chore: skip 1.0.1").code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1", "fixture@1.0.2"]);
    expect(onMaster("v1.0.2")).toBe(true);
  });

  it.each([
    ["feat: b", ["fixture@1.0.1", "fixture@1.1.0"], "1.1.0"],
    ["docs: b", ["fixture@1.0.1"], "1.0.1"],
  ])("merges the release on the next run when master moved to `%s` meanwhile", (moved, versions, version) => {
    commit("fix: a");
    git("push");
    sh(["git", "pull", "-q"], join(dir, "other"));
    const first = nextRun({ MOVE_MASTER: moved });
    expect(first).toMatchObject({ code: 0, out: expect.stringContaining("::warning::") });
    expect(remoteTags()).toContain("v1.0.1");
    expect(onMaster("v1.0.1")).toBe(false);

    expect(nextRun().code).toBe(0);
    expect(published()).toEqual(versions);
    expect(masterVersion()).toBe(version);
    expect(onMaster("v1.0.1")).toBe(true);
    expect(nextRun()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
  });

  it("keeps releasing from tags when the branch is protected", () => {
    commit("fix: b");
    git("push");
    hook("update", 'case "$1" in refs/heads/*) echo "GH006: Protected branch" >&2; exit 1;; esac');
    expect(nextRun().code).toBe(0);
    expect(onMaster("v1.0.1")).toBe(false);
    expect(nextRun()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });

    rmSync(join(remote, "hooks", "update"));
    commit("fix: c");
    expect(pushAndRelease().code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1", "fixture@1.0.2"]);
    expect(masterVersion()).toBe("1.0.2");
  });

  it("fails when nothing could be pushed after publishing, and the next run recovers", () => {
    commit("fix: a");
    git("push");
    hook("pre-receive", "exit 1");
    expect(nextRun()).toMatchObject({ code: 1, out: expect.stringContaining("published but not pushed") });

    rmSync(join(remote, "hooks", "pre-receive"));
    expect(nextRun().code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1"]);
    expect(onMaster("v1.0.1")).toBe(true);
  });

  it("recovers from several releases in a row that only reached their tags", () => {
    hook("update", 'case "$1$REVIEWED" in refs/heads/master) exit 1;; esac');
    const other = join(dir, "other");
    for (const version of ["1.0.1", "1.0.2", "1.0.3"]) {
      sh(["git", "commit", "--allow-empty", "-m", `fix: for ${version}`], other);
      expect(sh(["git", "push"], other, { REVIEWED: "1" }).code).toBe(0);
      expect(nextRun().code).toBe(0);
      expect(published()).toContain(`fixture@${version}`);
      expect(onMaster(`v${version}`)).toBe(false);
    }
    expect(nextRun()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
  });

  it.each(["v1.1.0", "v1.1.0-beta.1"])("ignores %s when it was released from another branch", (tag) => {
    git("checkout", "-b", "develop");
    writeFileSync(join(repo, "code.js"), "2\n");
    git("commit", "-am", "feat: unfinished");
    git("commit", "--allow-empty", "-m", `chore(release): ${tag.slice(1)}`);
    git("tag", tag);
    git("push", "origin", tag);
    git("checkout", "master");
    commit("fix: a");
    git("push");
    expect(nextRun({ PUBLISH: "rejected" }).code).toBe(1);
    expect(nextRun().code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1"]);
    expect(onMaster("v1.0.1")).toBe(true);
    expect(onMaster(tag)).toBe(false);
    expect(nextRun()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
  });

  it("ignores a prerelease cut directly from master", () => {
    git("checkout", "-b", "develop");
    sh(["npm", "version", "1.1.0-beta.1", "--message", "chore(release): %s"]);
    git("push", "origin", "v1.1.0-beta.1");
    git("checkout", "master");
    expect(pushAndRelease("fix: a").code).toBe(0);
    expect(masterVersion()).toBe("1.0.1");
  });

  it("leaves the repo untouched when the local prompt is declined, and merges the release once accepted", () => {
    commit("fix: a");
    git("push");
    sh(["git", "pull", "-q"], join(dir, "other"));
    nextRun({ MOVE_MASTER: "fix: b" });
    expect(onMaster("v1.0.1")).toBe(false);

    const local = { CI: "", GITHUB_ACTIONS: "" };
    git("fetch");
    git("reset", "--hard", "origin/master");
    const head = git("rev-parse", "HEAD");
    for (const answer of ["n\n", ""]) {
      expect(sh([process.execPath, script], repo, local, answer).code).toBe(0);
      expect(git("rev-parse", "HEAD")).toBe(head);
      expect(git("status", "-sb", "--porcelain")).toBe("## master...origin/master");
      expect(published()).toEqual(["fixture@1.0.1"]);
    }

    expect(sh([process.execPath, script], repo, local, "y\n").code).toBe(0);
    expect(published()).toEqual(["fixture@1.0.1", "fixture@1.0.2"]);
    expect(onMaster("v1.0.1")).toBe(true);
    expect(masterVersion()).toBe("1.0.2");
  });

  it("does not merge a newer tag that brings other changes", () => {
    git("checkout", "-b", "hotfix");
    writeFileSync(join(repo, "code.js"), "2\n");
    git("commit", "-am", "fix: unreviewed");
    git("tag", "v1.0.1");
    git("push", "origin", "v1.0.1");
    git("checkout", "master");
    const { code, out } = pushAndRelease("fix: a");
    expect(code).toBe(1);
    expect(out).toContain("Merge it by hand");
    expect(git("status", "-sb", "--porcelain")).toBe("## master...origin/master");
    expect(npmCalls()).toBe("");
  });

  describe("workflow check of the master tip", () => {
    const workflow = parse(
      readFileSync(join(import.meta.dirname, "..", ".github", "workflows", "release.yml"), "utf8"),
    ) as { jobs: { release: { steps: { id?: string; run?: string }[] } } };
    const check = workflow.jobs.release.steps.find((step) => step.id === "tip")?.run ?? "";
    const change = (message: string) => {
      writeFileSync(join(repo, "code.js"), `${message}\n`);
      git("commit", "-am", message);
      git("push");
      return git("rev-parse", "HEAD");
    };
    function checkTip(sha: string, commitsWithRun: string[] = []) {
      writeFileSync(join(dir, "runs"), commitsWithRun.join("\n"));
      writeFileSync(join(dir, "bin", "gh"), `#!/bin/sh\ngrep -c "$6" "${dir}/runs" || true\n`, { mode: 0o755 });
      const output = join(dir, "output");
      writeFileSync(output, "");
      const { code, out } = sh(["bash", "-e", "-c", check], repo, { GITHUB_SHA: sha, GITHUB_OUTPUT: output });
      return { code, out, verified: readFileSync(output, "utf8") === "verified=true\n" };
    }

    it("accepts the verified commit, also below its own release commit", () => {
      const sha = change("fix: a");
      expect(checkTip(sha)).toMatchObject({ code: 0, verified: true });
      expect(nextRun().code).toBe(0);
      expect(checkTip(sha)).toMatchObject({ code: 0, verified: true });
    });

    it("skips a re-run after a later commit was released", () => {
      const old = change("fix: a");
      const newer = change("fix: b");
      expect(nextRun().code).toBe(0);
      expect(git("rev-parse", "HEAD")).not.toBe(newer);
      expect(checkTip(old, [newer])).toMatchObject({ code: 0, verified: false, out: expect.stringContaining(newer) });
    });

    it("skips when master moved after the checkout", () => {
      const old = change("fix: a");
      const newer = change("fix: b");
      git("reset", "--hard", old);
      expect(checkTip(old, [newer])).toMatchObject({ code: 0, verified: false });
      expect(git("rev-parse", "HEAD")).toBe(old);
    });

    it("fails when no run covers the code on master", () => {
      const old = change("fix: a");
      const covered = change("fix: b");
      change("fix: c [skip ci]");
      expect(checkTip(old, [covered])).toMatchObject({ code: 1, verified: false });
    });

    it("never accepts an unverified checkout, even if master was reset to the verified commit", () => {
      const old = change("fix: a");
      const unverified = change("fix: b");
      git("push", "--force", "origin", `${old}:master`);
      expect(git("rev-parse", "HEAD")).toBe(unverified);
      expect(checkTip(old)).toMatchObject({ code: 1, verified: false });
    });
  });

  it.each<[string, () => void]>([
    ["the tree is dirty", () => writeFileSync(join(repo, "stray"), "")],
    ["the branch is not a release branch", () => git("checkout", "-b", "topic")],
    [
      "the remote is ahead",
      () => {
        git("push");
        git("reset", "--hard", "HEAD~1");
        commit("fix: b");
      },
    ],
    ["the registry is unreachable", () => (env.PING_EXIT = "1")],
    ["the local user is not logged in", () => Object.assign(env, { GITHUB_ACTIONS: "", WHOAMI_EXIT: "1" })],
  ])("refuses to publish when %s", (_case, arrange) => {
    commit("fix: a");
    arrange();
    const status = git("status", "--porcelain");
    expect(sh([process.execPath, script]).code).toBe(1);
    expect(npmCalls()).not.toMatch(/^(version|publish)/m);
    expect(git("tag")).toBe("v1.0.0");
    expect(git("status", "--porcelain")).toBe(status);
  });
});

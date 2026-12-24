import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const script = join(import.meta.dirname, "..", "scripts", "release.ts");
const npm = Bun.which("npm");

// The fake npm logs its arguments, runs `version` for real and never publishes.
describe.skipIf(process.platform === "win32" || !npm)("release script", () => {
  let dir: string;
  let repo: string;
  let remote: string;
  let env: Record<string, string>;

  function sh(cmd: string[], cwd = repo) {
    const result = Bun.spawnSync(cmd, { cwd, env, stdout: "pipe", stderr: "pipe" });
    return { code: result.exitCode, out: `${result.stdout}${result.stderr}`.trim() };
  }
  function git(...args: string[]): string {
    const { code, out } = sh(["git", ...args]);
    if (code !== 0) throw new Error(out);
    return out;
  }
  const commit = (message: string) => git("commit", "--allow-empty", "-m", message);
  const release = () => sh([process.execPath, script]);
  const npmCalls = () => (existsSync(join(dir, "npm.log")) ? readFileSync(join(dir, "npm.log"), "utf8") : "");
  const remoteRefs = () => git("ls-remote", remote);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ulis-release-"));
    repo = join(dir, "repo");
    remote = join(dir, "remote.git");
    mkdirSync(join(dir, "bin"));
    mkdirSync(repo);
    writeFileSync(
      join(dir, "bin", "npm"),
      `#!/bin/sh\necho "$@" >> "${dir}/npm.log"\n[ "$1" = version ] && exec "${npm}" "$@"\nexit "$PUBLISH_EXIT"\n`,
      { mode: 0o755 },
    );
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
      PUBLISH_EXIT: "0",
    };
    sh(["git", "init", "--bare", "-b", "master", remote], dir);
    git("init", "-b", "master");
    writeFileSync(join(repo, "package.json"), '{ "name": "fixture", "version": "1.0.0", "private": true }\n');
    git("add", ".");
    commit("chore(release): 1.0.0");
    git("tag", "v1.0.0");
    git("remote", "add", "origin", remote);
    git("push", "-u", "origin", "master", "--tags");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("versions, publishes with provenance, then pushes the commit and tag", () => {
    commit("fix: a");
    expect(release().code).toBe(0);
    expect(npmCalls()).toBe("version patch --message chore(release): %s\npublish --provenance\n");
    expect(git("log", "-1", "--format=%s")).toBe("chore(release): 1.0.1");
    expect(remoteRefs()).toContain(`${git("rev-parse", "HEAD")}\trefs/heads/master`);
    expect(remoteRefs()).toContain("refs/tags/v1.0.1");
  });

  it("does nothing without a release-worthy commit", () => {
    commit("docs: a");
    expect(release()).toMatchObject({ code: 0, out: expect.stringContaining("skipping publish") });
    expect(npmCalls()).toBe("");
  });

  it("undoes the version commit and tag when publishing fails", () => {
    commit("feat: a");
    const [head, refs] = [git("rev-parse", "HEAD"), remoteRefs()];
    env.PUBLISH_EXIT = "1";
    expect(release().code).toBe(1);
    expect(npmCalls()).toContain("publish");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("tag")).toBe("v1.0.0");
    expect(git("status", "--porcelain")).toBe("");
    expect(remoteRefs()).toBe(refs);
  });

  it("keeps an existing tag and does not publish when the version is taken", () => {
    git("tag", "v1.0.1", "v1.0.0");
    commit("fix: a");
    const head = git("rev-parse", "HEAD");
    // Bumps are counted from the newest tag, so v1.0.1 must sit on the same commit as v1.0.0.
    expect(release().code).toBe(1);
    expect(npmCalls()).not.toContain("publish");
    expect(git("rev-parse", "HEAD")).toBe(head);
    expect(git("tag")).toBe("v1.0.0\nv1.0.1");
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
  ])("refuses to publish when %s", (_case, arrange) => {
    commit("fix: a");
    arrange();
    expect(release().code).toBe(1);
    expect(npmCalls()).toBe("");
  });

  it("pushes only the tag when the branch is protected", () => {
    commit("fix: a");
    const hook = '#!/bin/sh\ncase "$1" in refs/heads/*) echo "GH006: Protected branch" >&2; exit 1;; esac\n';
    writeFileSync(join(remote, "hooks", "update"), hook, { mode: 0o755 });
    expect(release().code).toBe(0);
    expect(remoteRefs()).toContain("refs/tags/v1.0.1");
    expect(remoteRefs()).not.toContain(git("rev-parse", "HEAD~1"));
  });

  it("reports a failed push after publishing without undoing the release", () => {
    commit("fix: a");
    writeFileSync(join(remote, "hooks", "pre-receive"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    expect(release()).toMatchObject({ code: 1, out: expect.stringContaining("The package is published") });
    expect(git("tag")).toContain("v1.0.1");
  });
});

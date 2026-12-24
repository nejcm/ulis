// Uses a temp copy: `--source example` would install over this repo's own .claude/, .codex/ and .cursor/.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(join(import.meta.dirname, "../.."));
const destBase = mkdtempSync(join(tmpdir(), "ulis-dev-install-"));
const sourceDir = join(destBase, "example");

cpSync(join(repoRoot, "example"), sourceDir, { recursive: true });

console.log(`dev:install → ${destBase}`);

const result = spawnSync(
  process.execPath,
  [join(repoRoot, "src", "cli.ts"), "install", "--yes", "--source", sourceDir, ...process.argv.slice(2)],
  { cwd: repoRoot, stdio: "inherit" },
);

console.log(`\ndev:install wrote to ${destBase} — inspect it there, then delete it.`);
process.exit(result.status ?? 1);

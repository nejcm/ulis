import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// No module-level `afterEach`: Bun would run it for the first importing test file only.
const tmpRoots: string[] = [];

export function createTempRoot(prefix = "ulis-test-"): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  tmpRoots.push(root);
  return root;
}

export function cleanupTempRoots(): void {
  for (const root of tmpRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
}

export function readTextFile(path: string): string {
  return readFileSync(path, "utf-8");
}

export function writeTextFile(path: string, content = ""): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf-8");
}

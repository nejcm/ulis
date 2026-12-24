import { rmSync } from "node:fs";
import { join } from "node:path";

import type { Logger } from "../build.js";
import { cleanupTempRoots, createTempRoot as createRoot, readTextFile, writeTextFile } from "./fs.js";

// No module-level `afterEach`: Bun would run it for the first importing test file only.
const tmpRoots: string[] = [];

export function createTempRoot(): string {
  const root = createRoot("ulis-install-");
  tmpRoots.push(root);
  return root;
}

export function cleanupInstallTempRoots(): void {
  for (const root of tmpRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
  // `createRoot` also records the root in `fs.ts`'s own list, which nothing else here drains.
  cleanupTempRoots();
}

export const write = writeTextFile;
export const read = readTextFile;

export const silentLogger: Logger = {
  info() {},
  success() {},
  warn() {},
  error() {},
  dim() {},
  header() {},
};

export function createForgecodeOutput(outputDir: string): void {
  write(join(outputDir, "forgecode", "AGENTS.md"), "Forge global instructions.\n");
  write(join(outputDir, "forgecode", ".forge", ".mcp.json"), JSON.stringify({ mcpServers: {} }, null, 2));
}

export async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("Timed out waiting for condition.");
}

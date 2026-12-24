import type { spawnSync } from "node:child_process";

import { sanitizeLogText } from "./redact.js";

type SpawnSync = (
  command: string,
  args: readonly string[],
  options: Parameters<typeof spawnSync>[2],
) => { status: number | null };

export function commandExists(command: string, run: SpawnSync): boolean {
  const lookupCommand = process.platform === "win32" ? "where.exe" : "which";
  return run(lookupCommand, [command], { stdio: "ignore" }).status === 0;
}

const CMD_METACHARACTERS = /[&|<>^"%!()\r\n]/u;

// Node joins argv with spaces under a shell, so `--flag=a b` arrives as two arguments.
const ARG_WHITESPACE = /\s/u;

export function assertShellSafeArgv(argv: readonly string[]): void {
  const offending = argv.find((token) => CMD_METACHARACTERS.test(token) || ARG_WHITESPACE.test(token));
  if (offending !== undefined) {
    throw new Error(
      `Refusing to run a command containing shell metacharacters or spaces: ${sanitizeLogText(offending)}. ` +
        "Remove them from the skill or extension entry; a spaced argument goes in separate entries.",
    );
  }
}

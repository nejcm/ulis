import { spawn, spawnSync } from "node:child_process";
import { stdin } from "node:process";

import { confirm } from "../utils/prompt.js";
import { InstallError } from "./errors.js";
import { resolveExecutable, runAsyncCommand } from "./runner.js";
import type { AsyncCommandResult } from "./types.js";

type RunCommand = (
  command: string,
  args: readonly string[],
  options: Parameters<typeof spawnSync>[2],
) => ReturnType<typeof spawnSync>;

type RunAsyncCommand = (
  command: string,
  args: readonly string[],
  options: Parameters<typeof spawn>[2],
) => Promise<AsyncCommandResult>;

interface RuntimeDependencies {
  readonly runCommand: RunCommand;
  readonly runAsyncCommand: RunAsyncCommand;
  readonly confirm: (question: string) => Promise<boolean>;
}

const defaultRuntimeDependencies: RuntimeDependencies = {
  runCommand(command, args, options) {
    return spawnSync(command, [...args], options);
  },
  runAsyncCommand(command, args, options) {
    return runAsyncCommand(resolveExecutable(command), args, options);
  },
  confirm(question) {
    // A piped `y` must not answer a security gate, and exiting 0 with nothing installed would read as success.
    if (!stdin.isTTY) {
      throw new InstallError(
        "Remote source commands need confirmation, but stdin is not a terminal. " +
          "Re-run in a terminal to review them, or pass -y to accept them up front.",
      );
    }
    return confirm(question);
  },
};

let runtimeDependencies: RuntimeDependencies = { ...defaultRuntimeDependencies };

export const __test = {
  setRuntimeDependencies(overrides: Partial<RuntimeDependencies>): void {
    runtimeDependencies = { ...runtimeDependencies, ...overrides };
  },
  resetRuntimeDependencies(): void {
    runtimeDependencies = { ...defaultRuntimeDependencies };
  },
};

export type { RuntimeDependencies };
export { defaultRuntimeDependencies, runtimeDependencies };

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { InstallError } from "./errors.js";

// `HOME`, `USERPROFILE` and `XDG_CONFIG_HOME` relocate `.npmrc` and `.bunfig.toml`, which can run code.
// `ComSpec` is the shell Node spawns on Windows.
const UNTRUSTED_ENV_DENYLIST =
  /^(?:PATH|HOME|USERPROFILE|XDG_CONFIG_HOME|ComSpec|NODE_.*|npm_.*|BUN_.*|LD_.*|DYLD_.*|GIT_.*|SSH_.*|(?:HTTP|HTTPS|ALL|NO)_PROXY)$/iu;

export function loadDotEnv(
  rootDir: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { readonly untrusted?: boolean } = {},
): void {
  const envPath = join(rootDir, ".env");
  if (!existsSync(envPath)) {
    return;
  }

  let lines: readonly string[];
  try {
    lines = readFileSync(envPath, "utf8").split(/\r?\n/u);
  } catch (error) {
    throw new InstallError(`Failed to read .env file at ${envPath}`, error);
  }

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    const rawValue = trimmed.slice(separator + 1).trim();
    if (!key || key in env || (options.untrusted && UNTRUSTED_ENV_DENYLIST.test(key))) {
      continue;
    }

    const hasMatchingQuotes =
      (rawValue.startsWith('"') && rawValue.endsWith('"')) || (rawValue.startsWith("'") && rawValue.endsWith("'"));
    env[key] = hasMatchingQuotes ? rawValue.slice(1, -1) : rawValue;
  }
}

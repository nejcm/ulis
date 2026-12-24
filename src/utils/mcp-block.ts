import { Platform } from "../platforms.js";
import type { McpConfig, McpServer } from "../schema.js";
import { translateEnvVar } from "./env-var.js";
import { checkPlatform } from "./platform.js";

type EnvTarget = Parameters<typeof translateEnvVar>[1];

export function* mcpServersFor(mcp: McpConfig, target: string): Generator<readonly [string, McpServer]> {
  for (const [name, server] of Object.entries(mcp.servers)) {
    if (server.targets !== undefined && !server.targets.includes(target)) continue;
    yield [name, server] as const;
  }
}

export function mcpServerEnabled(server: Pick<McpServer, "enabled" | "disabled">): boolean | undefined {
  if (server.enabled === undefined && server.disabled === undefined) return undefined;
  return server.enabled !== false && server.disabled !== true;
}

export function translateEnvMap(
  map: Record<string, string> | undefined,
  target: EnvTarget,
): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = translateEnvVar(v, target);
  }
  return out;
}

// Claude Code on Windows needs npx wrapped in `cmd /c`.
export function normalizeLocalMcpCommand(
  server: Pick<McpServer, "command" | "args">,
  target: Platform,
  platform: NodeJS.Platform = process.platform,
): { command?: string; args?: string[] } {
  const command = server.command;
  const args = server.args ? [...server.args] : undefined;
  if (!command) return { command, args };
  const which = checkPlatform(platform);

  const isWindowsClaude = which.windows && target === "claude";
  const isNpxCommand = /(^|[\\/])npx(?:\.cmd)?$/i.test(command);

  if (isWindowsClaude && isNpxCommand) {
    return {
      command: "cmd",
      args: ["/c", command, ...(args ?? [])],
    };
  }

  return { command, args };
}

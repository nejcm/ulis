import { join } from "node:path";

import { isSamePath, PLATFORM_DIRS, platformConfigDir, resolvePlatformDirSegment } from "../platforms.js";
import type { PreservedNativeConfigSpec } from "./preserved-native-configs.js";

export const PRESERVED_NATIVE_CONFIGS = [
  {
    platform: "opencode",
    label: "opencode.json",
    names: ["opencode.json"],
    generatedPath: (context) => join(context.outputDir, "opencode", "opencode.json"),
    targetPath: (context) => join(platformConfigDir("opencode", context.destBase, context.userHome), "opencode.json"),
    preservedPaths: [["mcp"]],
    mcpKey: "mcp",
  },
  {
    platform: "claude",
    label: "settings.json",
    names: ["settings.json"],
    generatedPath: (context) => join(context.outputDir, "claude", "settings.json"),
    targetPath: (context) => join(platformConfigDir("claude", context.destBase, context.userHome), "settings.json"),
    preservedPaths: [
      ["hooks"],
      ["statusLine"],
      ["enabledPlugins"],
      ["extraKnownMarketplaces"],
      ["autoUpdatesChannel"],
      ["agentPushNotifEnabled"],
      ["theme"],
    ],
    overlay: "json",
  },
  {
    platform: "claude",
    label: "settings.local.json",
    names: ["settings.local.json"],
    generatedPath: (context) => join(context.outputDir, "claude", "settings.local.json"),
    targetPath: (context) =>
      join(platformConfigDir("claude", context.destBase, context.userHome), "settings.local.json"),
    preservedPaths: [[]],
    overlay: "json",
  },
  {
    platform: "claude",
    label: ".claude.json / .mcp.json",
    names: [".claude.json", ".mcp.json"],
    generatedPath: (context) => join(context.outputDir, "claude", ".claude.json"),
    // Claude Code reads MCP servers from `~/.claude.json` globally, but from `<cwd>/.mcp.json` in a project.
    targetPath: (context) =>
      isSamePath(context.destBase, context.userHome)
        ? join(context.destBase, ".claude.json")
        : join(context.destBase, ".mcp.json"),
    preservedPaths: [["mcpServers"]],
    mcpKey: "mcpServers",
    ownership: (context) => (isSamePath(context.destBase, context.userHome) ? "paths" : "file"),
    overlay: (context) => (isSamePath(context.destBase, context.userHome) ? "json" : undefined),
  },
  {
    platform: "codex",
    label: "config.toml",
    names: ["config.toml"],
    generatedPath: (context) => join(context.outputDir, "codex", "config.toml"),
    targetPath: (context) => join(platformConfigDir("codex", context.destBase, context.userHome), "config.toml"),
    preservedPaths: [["projects"], ["hooks"], ["mcp_servers"], ["tui"], ["notice"], ["features"]],
    mcpKey: "mcp_servers",
    overlay: "toml",
  },
  {
    platform: "cursor",
    label: "mcp.json",
    names: ["mcp.json"],
    generatedPath: (context) => join(context.outputDir, "cursor", "mcp.json"),
    targetPath: (context) => join(platformConfigDir("cursor", context.destBase, context.userHome), "mcp.json"),
    preservedPaths: [["mcpServers"]],
    mcpKey: "mcpServers",
  },
  {
    platform: "forgecode",
    label: ".mcp.json",
    names: [".mcp.json"],
    generatedPath: (context) =>
      join(context.outputDir, "forgecode", resolvePlatformDirSegment(PLATFORM_DIRS.forgecode.project), ".mcp.json"),
    targetPath: (context) => join(platformConfigDir("forgecode", context.destBase, context.userHome), ".mcp.json"),
    preservedPaths: [["mcpServers"]],
    mcpKey: "mcpServers",
  },
  {
    platform: "forgecode",
    label: ".forge.toml",
    overlay: "toml",
    names: [".forge.toml"],
    generatedPath: (context) => join(context.outputDir, "forgecode", ".forge.toml"),
    targetPath: (context) => join(platformConfigDir("forgecode", context.destBase, context.userHome), ".forge.toml"),
    preservedPaths: [[]],
  },
  {
    platform: "antigravity",
    label: "mcp_config.json",
    names: ["mcp_config.json"],
    generatedPath: (context) => join(context.outputDir, "antigravity", "mcp_config.json"),
    targetPath: (context) =>
      join(platformConfigDir("antigravity", context.destBase, context.userHome), "mcp_config.json"),
    preservedPaths: [["mcpServers"]],
    mcpKey: "mcpServers",
  },
  {
    platform: "hermes",
    label: "config.yaml",
    names: ["config.yaml"],
    generatedPath: (context) => join(context.outputDir, "hermes", "config.yaml"),
    targetPath: (context) => join(platformConfigDir("hermes", context.destBase, context.userHome), "config.yaml"),
    preservedPaths: [["mcp_servers"]],
    mcpKey: "mcp_servers",
    overlay: "yaml",
    scope: "global",
  },
  {
    platform: "devin",
    label: "mcp_config.json",
    names: ["mcp_config.json"],
    generatedPath: (context) => join(context.outputDir, "devin", "mcp_config.json"),
    targetPath: (context) => join(platformConfigDir("devin", context.destBase, context.userHome), "mcp_config.json"),
    preservedPaths: [["mcpServers"]],
    mcpKey: "mcpServers",
    overlay: "json",
    jsonComments: true,
    reservedNames: ["mcp_config.local.json", "config.local.json", "global_rules.md"],
  },
  {
    platform: "devin",
    label: "config.json",
    names: ["config.json"],
    generatedPath: (context) => join(context.outputDir, "devin", "config.json"),
    targetPath: (context) => join(platformConfigDir("devin", context.destBase, context.userHome), "config.json"),
    preservedPaths: [[]],
    overlay: "json",
    jsonComments: true,
  },
] as const satisfies readonly PreservedNativeConfigSpec[];

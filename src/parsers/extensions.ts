import { ExtensionsConfigSchema, type Extension, type ExtensionsConfig } from "../schema.js";
import { loadValidatedConfigFile, type ConfigDiagnosticOptions } from "../utils/config-loader.js";

const EXTENSION_CONFIG_KEYS = [
  "*",
  "claude",
  "opencode",
  "codex",
  "cursor",
  "forgecode",
  "antigravity",
  "hermes",
  "devin",
] as const;

export function loadExtensions(sourceDir: string, diagnostic?: ConfigDiagnosticOptions): ExtensionsConfig {
  return loadValidatedConfigFile({
    dir: sourceDir,
    baseName: "extensions",
    schema: ExtensionsConfigSchema,
    defaultValue: {},
    diagnostic,
  });
}

function mergeExtensionList(lists: readonly (readonly Extension[])[]): Extension[] {
  const seen = new Map<string, Extension>();
  for (const list of lists) {
    for (const extension of list) {
      seen.set(extension.key ?? extension.name, extension);
    }
  }
  return [...seen.values()];
}

export function mergeExtensionsConfigs(configs: readonly ExtensionsConfig[]): ExtensionsConfig {
  const merged: ExtensionsConfig = {};

  for (const key of EXTENSION_CONFIG_KEYS) {
    const lists = configs.map((config) => config[key]?.extensions ?? []);
    const extensions = mergeExtensionList(lists);
    if (extensions.length === 0) continue;

    merged[key] = { extensions };
  }

  return merged;
}

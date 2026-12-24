import { mergeExtensionsConfigs } from "../parsers/extensions.js";
import type { ParsedProject } from "../parsers/index.js";
import { mergeSkillsConfigs } from "../parsers/skills.js";
import type { McpConfig, PermissionsConfig } from "../schema.js";

function deduplicateByName<T extends { name: string }>(items: readonly T[]): readonly T[] {
  const seen = new Map<string, T>();
  for (const item of items) {
    seen.set(item.name, item);
  }
  return [...seen.values()];
}

function mergeMcp(configs: readonly McpConfig[]): McpConfig {
  const servers: McpConfig["servers"] = {};
  for (const config of configs) {
    Object.assign(servers, config.servers);
  }
  return { servers };
}

function dedupeList(items: readonly string[] | undefined): string[] | undefined {
  if (items === undefined) return undefined;
  return [...new Set(items)];
}

function mergePermissions(configs: readonly (PermissionsConfig | undefined)[]): PermissionsConfig | undefined {
  const defined = configs.filter((c): c is NonNullable<PermissionsConfig> => c != null);
  if (defined.length === 0) return undefined;

  const result: NonNullable<PermissionsConfig> = {};

  for (const config of defined) {
    if (config?.claude) {
      result.claude = {
        ...result.claude,
        ...config.claude,
        allow: dedupeList(config.claude.allow) ?? result.claude?.allow,
        deny: dedupeList(config.claude.deny) ?? result.claude?.deny,
        ask: dedupeList(config.claude.ask) ?? result.claude?.ask,
        additionalDirectories: dedupeList(config.claude.additionalDirectories) ?? result.claude?.additionalDirectories,
      };
    }
    if (config?.opencode) result.opencode = { ...result.opencode, ...config.opencode };
    if (config?.codex) result.codex = { ...result.codex, ...config.codex };
    if (config?.cursor) {
      result.cursor = {
        ...result.cursor,
        ...config.cursor,
        mcpAllowlist: dedupeList(config.cursor.mcpAllowlist) ?? result.cursor?.mcpAllowlist,
        terminalAllowlist: dedupeList(config.cursor.terminalAllowlist) ?? result.cursor?.terminalAllowlist,
      };
    }
    if (config?.devin) {
      result.devin = {
        allow: dedupeList(config.devin.allow) ?? result.devin?.allow,
        deny: dedupeList(config.devin.deny) ?? result.devin?.deny,
        ask: dedupeList(config.devin.ask) ?? result.devin?.ask,
      };
    }
  }

  return result;
}

// Later entries win, so callers must pass the base project last.
export function mergeProjects(projects: readonly ParsedProject[]): ParsedProject {
  if (projects.length === 0) throw new Error("mergeProjects requires at least one project");
  if (projects.length === 1) return projects[0]!;

  const base = projects[projects.length - 1]!;

  const allAgents = projects.flatMap((p) => [...p.agents]);
  const allSkills = projects.flatMap((p) => [...p.skills]);
  const allRules = projects.flatMap((p) => [...p.rules]);

  return {
    agents: deduplicateByName(allAgents),
    skills: deduplicateByName(allSkills),
    rules: deduplicateByName(allRules),
    mcp: mergeMcp(projects.map((p) => p.mcp)),
    permissions: mergePermissions(projects.map((p) => p.permissions)),
    // The install path builds these two configs with the same mergers; the two must not diverge.
    skillsConfig: mergeSkillsConfigs(projects.map((p) => p.skillsConfig)),
    extensionsConfig: mergeExtensionsConfigs(projects.map((p) => p.extensionsConfig)),
    ulisConfig: base.ulisConfig,
    sourceDir: base.sourceDir,
    sourceDirs: projects.flatMap((project) => project.sourceDirs ?? [project.sourceDir]),
  };
}

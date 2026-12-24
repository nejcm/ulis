import { SkillsConfigSchema, type GlobalSkill, type SkillsConfig } from "../schema.js";
import { loadValidatedConfigFile, type ConfigDiagnosticOptions } from "../utils/config-loader.js";

const SKILL_CONFIG_KEYS = [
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

export function loadSkills(sourceDir: string, diagnostic?: ConfigDiagnosticOptions): SkillsConfig {
  return loadValidatedConfigFile({
    dir: sourceDir,
    baseName: "skills",
    schema: SkillsConfigSchema,
    defaultValue: {},
    diagnostic,
  });
}

function mergeSkillList(lists: readonly (readonly GlobalSkill[])[]): GlobalSkill[] {
  const seen = new Map<string, GlobalSkill>();
  for (const list of lists) {
    for (const skill of list) {
      seen.set(skill.key ?? skill.name, skill);
    }
  }
  return [...seen.values()];
}

export function mergeSkillsConfigs(configs: readonly SkillsConfig[]): SkillsConfig {
  const merged: SkillsConfig = {};

  for (const key of SKILL_CONFIG_KEYS) {
    const lists = configs.map((config) => config[key]?.skills ?? []);
    const skills = mergeSkillList(lists);
    if (skills.length === 0) continue;

    merged[key] = { skills };
  }

  return merged;
}

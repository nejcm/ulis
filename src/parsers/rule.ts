import { RuleFrontmatterSchema, type RuleFrontmatter } from "../schema.js";
import type { DiagnosticOrigin } from "../types.js";
import { ParseError, readMarkdownDir } from "./_shared.js";

export interface ParsedRule {
  name: string;
  filename: string;
  frontmatter: RuleFrontmatter;
  body: string;
  origin?: DiagnosticOrigin;
}

export type RulePlatform = "claude" | "opencode" | "codex" | "cursor" | "forgecode" | "antigravity" | "devin";

export function enabledRulesFor(rules: readonly ParsedRule[], platform: RulePlatform): readonly ParsedRule[] {
  return rules.filter((r) => r.frontmatter.platforms?.[platform]?.enabled !== false);
}

export function parseRules(rulesDir: string): readonly ParsedRule[] {
  const { items, errors } = readMarkdownDir(
    rulesDir,
    RuleFrontmatterSchema,
    "rule",
    (name, frontmatter, body, relFile, origin) => ({ name, filename: relFile, frontmatter, body, origin }),
    { recursive: true },
  );
  if (errors.length > 0) throw errors[0] as ParseError;
  return items;
}

import { join } from "node:path";

import type { ParsedRule } from "../../parsers/rule.js";
import { sanitizeInstructionText } from "../../utils/policy-comments.js";
import type { FileArtifact } from "../types.js";

export interface RulesIndexOptions {
  artifactPrefix: string;
  indexPath: string;
  referencePrefix?: string;
}

export function buildRulesIndex(
  enabledRules: readonly ParsedRule[],
  opts: RulesIndexOptions,
): { artifacts: readonly FileArtifact[]; appendEntry: { path: string; content: string } } | null {
  if (enabledRules.length === 0) return null;

  const artifacts: FileArtifact[] = [];

  for (const rule of enabledRules) {
    const contents = rule.body.endsWith("\n") ? rule.body : `${rule.body}\n`;
    artifacts.push({ path: join(opts.artifactPrefix, rule.filename), contents });
  }

  const indexLines = [
    "## Rules",
    "",
    "The following rules contain guidelines you should apply when relevant.",
    "Read the referenced file when working in the indicated context.",
    "",
  ];
  for (const rule of enabledRules) {
    const referencePrefix = opts.referencePrefix ?? opts.artifactPrefix;
    const referencedRulePath = join(referencePrefix, rule.filename).replaceAll("\\", "/");
    let line = `- **${sanitizeInstructionText(rule.name)}** (\`${sanitizeInstructionText(referencedRulePath)}\`)`;
    if (rule.frontmatter.description) line += `: ${sanitizeInstructionText(rule.frontmatter.description)}`;
    if (rule.frontmatter.paths?.length) {
      line += ` — apply when working in ${rule.frontmatter.paths.map(sanitizeInstructionText).join(", ")}`;
    }
    indexLines.push(line);
  }

  return {
    artifacts,
    appendEntry: { path: opts.indexPath, content: indexLines.join("\n") + "\n" },
  };
}

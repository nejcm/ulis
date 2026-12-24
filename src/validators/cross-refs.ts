import { withOrigin } from "../diagnostics.js";
import type { ParsedAgent } from "../parsers/agent.js";
import type { ParsedSkill } from "../parsers/skill.js";
import type { McpConfig } from "../schema.js";
import type { Diagnostic } from "../types.js";

export type { Diagnostic };

export function validateCrossRefs(
  agents: readonly ParsedAgent[],
  skills: readonly ParsedSkill[],
  mcp: McpConfig,
): readonly Diagnostic[] {
  const diags: Diagnostic[] = [];

  const agentNames = new Set(agents.map((a) => a.name));
  const skillNames = new Set(skills.map((s) => s.name));
  const mcpServerNames = new Set(Object.keys(mcp.servers));

  for (const agent of agents) {
    if (agent.frontmatter.skills) {
      for (const skillRef of agent.frontmatter.skills) {
        if (!skillNames.has(skillRef)) {
          diags.push({
            level: "warning",
            entity: `agent:${agent.name}`,
            message: `References skill "${skillRef}" which is not defined in skills/`,
            suggestion: `Create skills/${skillRef}/SKILL.md or remove the reference`,
            ...withOrigin(agent.origin, { fieldPath: "skills[]", target: "all" }),
          });
        }
      }
    }

    if (agent.frontmatter.mcpServers) {
      for (const mcpRef of agent.frontmatter.mcpServers) {
        if (!mcpServerNames.has(mcpRef)) {
          diags.push({
            level: "error",
            entity: `agent:${agent.name}`,
            message: `References MCP server "${mcpRef}" which is not defined in mcp.yaml`,
            suggestion: `Add "${mcpRef}" to mcp.yaml or remove the reference`,
            ...withOrigin(agent.origin, { fieldPath: "mcpServers[]", target: "all" }),
          });
        }
      }
    }

    const { tools } = agent.frontmatter;
    const agentTool = typeof tools !== "string" ? tools.agent : undefined;
    if (Array.isArray(agentTool)) {
      for (const subagentRef of agentTool) {
        if (!agentNames.has(subagentRef)) {
          diags.push({
            level: "warning",
            entity: `agent:${agent.name}`,
            message: `Subagent allowlist references "${subagentRef}" which is not defined in agents/`,
            suggestion: `Create agents/${subagentRef}.md or remove from allowlist`,
            ...withOrigin(agent.origin, { fieldPath: "tools.agent[]", target: "all" }),
          });
        }
      }
    }
  }

  return diags;
}

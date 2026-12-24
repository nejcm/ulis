import { join } from "node:path";

import type { ParsedAgent } from "../../../parsers/agent.js";
import { buildPolicyCommentBlock } from "../../../utils/policy-comments.js";
import { allMappedToolNames, mapTools } from "../../../utils/tool-mapper.js";
import { blockedCommandHooks } from "../../shared/security-hooks.js";
import { partitionReservedExtras, serializeYamlFrontmatter } from "../../shared/yaml.js";
import type { FileArtifact } from "../../types.js";

// List every key this generator can emit, even if few agents do: an extra must never claim `hooks`.
const CLAUDE_GENERATED_KEYS = new Set([
  "name",
  "description",
  "model",
  "tools",
  "disallowedTools",
  "permissionMode",
  "maxTurns",
  "effort",
  "background",
  "isolation",
  "memory",
  "skills",
  "mcpServers",
  "hooks",
  "color",
  "initialPrompt",
]);

function subagentFrontmatter(agent: ParsedAgent): string {
  const { frontmatter: fm } = agent;
  const claudePlatform = fm.platforms?.claude;

  const {
    enabled: _enabled,
    model: _model,
    permissionMode: _permissionMode,
    disallowedTools: _disallowedTools,
    initialPrompt: _initialPrompt,
    ...claudeExtra
  } = (claudePlatform ?? {}) as Record<string, unknown>;

  const data: Record<string, unknown> = {};

  data.name = agent.name;
  data.description = fm.description;

  const model = claudePlatform?.model ?? fm.model;
  if (model) data.model = model;

  const allowedTools = mapTools(fm.tools, "claude");
  // Empty allowlists fail to launch; deny the documented tools: https://code.claude.com/docs/en/tools-reference
  const denyAll = typeof fm.tools === "object" && allowedTools.length === 0;
  const disallowedTools = [
    ...(claudePlatform?.disallowedTools ?? []),
    ...(fm.toolPolicy?.avoid ?? []),
    ...(denyAll
      ? [
          ...allMappedToolNames("claude"),
          "Agent",
          "Artifact",
          "AskUserQuestion",
          "CronCreate",
          "CronDelete",
          "CronList",
          "EndConversation",
          "EnterPlanMode",
          "EnterWorktree",
          "ExitPlanMode",
          "ExitWorktree",
          "ListAgents",
          "ListMcpResourcesTool",
          "LSP",
          "Monitor",
          "PowerShell",
          "PushNotification",
          "ReadMcpResourceTool",
          "RemoteTrigger",
          "ReportFindings",
          "ScheduleWakeup",
          "SendFeedback",
          "SendMessage",
          "SendUserFile",
          "ShareOnboardingGuide",
          "Skill",
          "SubagentHandback",
          "TaskCreate",
          "TaskGet",
          "TaskList",
          "TaskOutput",
          "TaskStop",
          "TaskUpdate",
          "TodoWrite",
          "ToolSearch",
          "WaitForMcpServers",
          "Workflow",
          "mcp__*",
        ]
      : []),
  ];

  if (allowedTools.length > 0) data.tools = allowedTools.join(", ");
  if (disallowedTools.length > 0) {
    data.disallowedTools = [...new Set(disallowedTools)].join(", ");
  }

  let permissionMode = claudePlatform?.permissionMode;
  if (fm.security?.permissionLevel === "readonly") {
    permissionMode = "plan";
  } else if (fm.security?.requireApproval?.length || fm.toolPolicy?.requireConfirmation?.length) {
    permissionMode ??= "default";
  }
  if (permissionMode) data.permissionMode = permissionMode;

  if (fm.maxTurns !== undefined) data.maxTurns = fm.maxTurns;
  if (fm.effort) data.effort = fm.effort;
  if (fm.background) data.background = true;
  if (fm.isolation && fm.isolation !== "none") data.isolation = fm.isolation;
  if (fm.memory && fm.memory !== "none") data.memory = fm.memory;

  if (fm.skills && fm.skills.length > 0) data.skills = [...fm.skills];
  if (fm.mcpServers && fm.mcpServers.length > 0) data.mcpServers = [...fm.mcpServers];

  const mergedPreToolUse = [...(fm.hooks?.PreToolUse ?? []), ...blockedCommandHooks(fm.security)];
  const mergedHooks = {
    ...(fm.hooks ?? {}),
    ...(mergedPreToolUse.length > 0 ? { PreToolUse: mergedPreToolUse } : {}),
  };

  const hasHooks = Object.values(mergedHooks).some((v) => Array.isArray(v) && v.length > 0);
  if (hasHooks) {
    const hooks: Record<string, unknown> = {};
    for (const [event, entries] of Object.entries(mergedHooks)) {
      if (!entries || (entries as unknown[]).length === 0) continue;
      hooks[event] = (entries as Array<{ matcher?: string; if?: string; command: string }>).map((entry) => ({
        ...(entry.matcher ? { matcher: entry.matcher } : {}),
        hooks: [{ type: "command", ...(entry.if ? { if: entry.if } : {}), command: entry.command }],
      }));
    }
    data.hooks = hooks;
  }

  if (fm.color) data.color = fm.color;
  if (claudePlatform?.initialPrompt) data.initialPrompt = claudePlatform.initialPrompt;

  for (const key of Object.keys(data)) {
    if (!CLAUDE_GENERATED_KEYS.has(key)) {
      throw new Error(`Claude frontmatter key is not declared in CLAUDE_GENERATED_KEYS: ${key}`);
    }
  }

  const { extras, notes } = partitionReservedExtras(claudeExtra, CLAUDE_GENERATED_KEYS);
  Object.assign(data, extras);

  return serializeYamlFrontmatter(data, notes);
}

export function buildClaudeAgentArtifact(agent: ParsedAgent): FileArtifact {
  const frontmatter = subagentFrontmatter(agent);
  const policyBlock = buildPolicyCommentBlock(agent.frontmatter, "md");
  const bodyWithPolicy = policyBlock ? `${policyBlock}\n${agent.body.trim()}` : agent.body.trim();
  return {
    path: join("agents", `${agent.name}.md`),
    contents: `${frontmatter}\n\n${bodyWithPolicy}\n`,
  };
}

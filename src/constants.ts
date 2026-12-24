export const EFFORT_LEVELS = ["low", "medium", "high", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const AGENT_ISOLATION_MODES = ["worktree", "none"] as const;
export type AgentIsolationMode = (typeof AGENT_ISOLATION_MODES)[number];

export const SKILL_ISOLATION_MODES = ["fork", "none"] as const;
export type SkillIsolationMode = (typeof SKILL_ISOLATION_MODES)[number];

export const MEMORY_SCOPES = ["user", "project", "local", "none"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const AGENT_COLORS = ["red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan"] as const;
export type AgentColor = (typeof AGENT_COLORS)[number];

export const CONTEXT_PRIORITIES = ["low", "normal", "high"] as const;
export type ContextPriority = (typeof CONTEXT_PRIORITIES)[number];

export const PERMISSION_LEVELS = ["readonly", "readwrite", "full"] as const;
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

export const APPROVAL_ACTIONS = ["write", "edit", "bash", "agent", "mcp"] as const;
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[number];

export const CLAUDE_PERMISSION_MODES = [
  "default",
  "auto",
  "acceptEdits",
  "dontAsk",
  "bypassPermissions",
  "plan",
] as const;
export type ClaudePermissionMode = (typeof CLAUDE_PERMISSION_MODES)[number];

export const OPENCODE_AGENT_MODES = ["primary", "subagent", "all"] as const;
export type OpenCodeAgentMode = (typeof OPENCODE_AGENT_MODES)[number];

export const OPENCODE_PERMISSION_ACTIONS = ["ask", "allow", "deny"] as const;
export type OpenCodePermissionAction = (typeof OPENCODE_PERMISSION_ACTIONS)[number];

export const SHELL_TYPES = ["bash", "powershell"] as const;
export type ShellType = (typeof SHELL_TYPES)[number];

export const CODEX_APPROVAL_MODES = ["untrusted", "on-failure", "on-request", "granular", "never"] as const;
export type CodexApprovalMode = (typeof CODEX_APPROVAL_MODES)[number];

export const OPENCODE_PERMISSION_TOOLS = [
  "read",
  "edit",
  "glob",
  "grep",
  "list",
  "external_directory",
  "bash",
  "task",
  "skill",
  "question",
  "webfetch",
  "websearch",
  "codesearch",
  "lsp",
  "todowrite",
  "doom_loop",
] as const;
export type OpenCodePermissionTool = (typeof OPENCODE_PERMISSION_TOOLS)[number];

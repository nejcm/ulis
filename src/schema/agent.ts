import { z } from "zod";

import {
  AGENT_COLORS,
  AGENT_ISOLATION_MODES,
  APPROVAL_ACTIONS,
  CLAUDE_PERMISSION_MODES,
  CODEX_APPROVAL_MODES,
  CONTEXT_PRIORITIES,
  EFFORT_LEVELS,
  MEMORY_SCOPES,
  OPENCODE_AGENT_MODES,
  OPENCODE_PERMISSION_ACTIONS,
  PERMISSION_LEVELS,
} from "../constants.js";
import { ALL_MODELS, CLAUDE_MODELS, CODEX_MODELS, CURSOR_MODELS, OPENCODE_MODELS } from "../models.js";
import { HooksSchema, ToolPermissionsSchema, knownStringSchema } from "./shared.js";

const ModelSchema = knownStringSchema(ALL_MODELS);
const ClaudeModelSchema = knownStringSchema(CLAUDE_MODELS);
const OpenCodeModelSchema = knownStringSchema(OPENCODE_MODELS);
const CodexModelSchema = knownStringSchema(CODEX_MODELS);
const CursorModelSchema = knownStringSchema(CURSOR_MODELS);

export const AgentFrontmatterSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^(?!-)(?!.*--)(?!.*-$)[a-z0-9-]+$/u)
      .optional(),
    description: z.string(),

    model: ModelSchema.optional(),
    temperature: z.number().min(0).max(1).optional(),
    effort: z.enum(EFFORT_LEVELS).optional(),

    tools: ToolPermissionsSchema,

    maxTurns: z.number().int().positive().optional(),
    background: z.boolean().optional(),
    isolation: z.enum(AGENT_ISOLATION_MODES).optional(),

    memory: z.enum(MEMORY_SCOPES).optional(),
    skills: z.array(z.string()).optional(),

    hooks: HooksSchema.optional(),

    mcpServers: z.array(z.string()).optional(),

    contextHints: z
      .object({
        maxInputTokens: z.number().positive().optional(),
        excludeFromContext: z.array(z.string()).optional(),
        priority: z.enum(CONTEXT_PRIORITIES).default("normal"),
      })
      .optional(),

    toolPolicy: z
      .object({
        prefer: z.array(z.string()).optional(),
        avoid: z.array(z.string()).optional(),
        requireConfirmation: z.array(z.string()).optional(),
      })
      .optional(),

    security: z
      .object({
        permissionLevel: z.enum(PERMISSION_LEVELS).default("readwrite"),
        blockedCommands: z.array(z.string()).optional(),
        restrictedPaths: z.array(z.string()).optional(),
        requireApproval: z.array(z.enum(APPROVAL_ACTIONS)).optional(),
        rateLimit: z.object({ perHour: z.number().positive() }).optional(),
      })
      .optional(),

    color: z.enum(AGENT_COLORS).optional(),
    tags: z.array(z.string()).default([]),

    platforms: z
      .object({
        claude: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: ClaudeModelSchema.optional(),
            permissionMode: z.enum(CLAUDE_PERMISSION_MODES).optional(),
            disallowedTools: z.array(z.string()).optional(),
            initialPrompt: z.string().optional(),
          })
          .optional(),
        opencode: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: OpenCodeModelSchema.optional(),
            mode: z.enum(OPENCODE_AGENT_MODES).default("subagent"),
            top_p: z.number().min(0).max(1).optional(),
            rate_limit_per_hour: z.number().optional(),
            permission: z
              .object({
                edit: z.enum(OPENCODE_PERMISSION_ACTIONS).optional(),
                bash: z.enum(OPENCODE_PERMISSION_ACTIONS).optional(),
              })
              .optional(),
            hidden: z.boolean().optional(),
            disable: z.boolean().optional(),
          })
          .optional(),
        codex: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: CodexModelSchema.optional(),
            sandbox_mode: z.string().optional(),
            model_reasoning_effort: z.string().optional(),
            nickname_candidates: z.array(z.string()).optional(),
            mcp_servers: z.record(z.string(), z.unknown()).optional(),
          })
          .optional(),
        cursor: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: CursorModelSchema.optional(),
            readonly: z.boolean().optional(),
            is_background: z.boolean().optional(),
          })
          .optional(),
        forgecode: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: z.string().optional(),
            provider: z.string().optional(),
            temperature: z.number().min(0).max(2).optional(),
            top_p: z.number().min(0).max(1).optional(),
            top_k: z.number().int().min(1).max(1000).optional(),
            max_tokens: z.number().int().min(1).max(100000).optional(),
            max_turns: z.number().int().positive().optional(),
            max_requests_per_turn: z.number().int().positive().optional(),
            max_tool_failure_per_turn: z.number().int().positive().optional(),
            tool_supported: z.boolean().optional(),
            user_prompt: z.string().optional(),
            reasoning: z
              .looseObject({
                enabled: z.boolean().optional(),
                effort: z.enum(["low", "medium", "high"]).optional(),
                max_tokens: z.number().int().positive().optional(),
                exclude: z.boolean().optional(),
              })
              .optional(),
          })
          .optional(),
        antigravity: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: z.enum(["inherit", "flash", "pro"]).optional(),
            tools: z.array(z.string()).optional(),
            mainAgent: z.boolean().optional(),
            subagent: z.boolean().optional(),
            commandExecutionPolicy: z.enum(["sandbox", "off", "auto", "eager"]).optional(),
            mcpServers: z.array(z.record(z.string(), z.unknown())).optional(),
            skills: z.array(z.string()).optional(),
            plugins: z.array(z.string()).optional(),
          })
          .optional(),
        devin: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: z.string().optional(),
            "allowed-tools": z.array(z.string()).optional(),
            tools: z.array(z.string()).optional(),
            "max-nesting": z.number().int().nonnegative().optional(),
          })
          .optional(),
      })
      .loose()
      .optional(),
  })
  .loose();

export type AgentFrontmatter = z.infer<typeof AgentFrontmatterSchema>;
export type ContextHints = NonNullable<AgentFrontmatter["contextHints"]>;
export type ToolPolicy = NonNullable<AgentFrontmatter["toolPolicy"]>;
export type SecurityPolicy = NonNullable<AgentFrontmatter["security"]>;

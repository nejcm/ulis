import { z } from "zod";

import { EFFORT_LEVELS, SHELL_TYPES, SKILL_ISOLATION_MODES } from "../constants.js";
import { ALL_MODELS, CLAUDE_MODELS, CODEX_MODELS, CURSOR_MODELS, OPENCODE_MODELS } from "../models.js";
import { HooksSchema, ToolPermissionsSchema, knownStringSchema } from "./shared.js";

const ModelSchema = knownStringSchema(ALL_MODELS);
const ClaudeModelSchema = knownStringSchema(CLAUDE_MODELS);
const OpenCodeModelSchema = knownStringSchema(OPENCODE_MODELS);
const CodexModelSchema = knownStringSchema(CODEX_MODELS);
const CursorModelSchema = knownStringSchema(CURSOR_MODELS);

export const SkillFrontmatterSchema = z
  .object({
    key: z.string().optional(),
    name: z
      .string()
      .min(1)
      .max(64)
      .regex(/^(?!-)(?!.*--)(?!.*-$)[\p{Ll}\p{Nd}-]+$/u),
    description: z.string().min(1).max(1024),
    license: z.string().optional(),
    compatibility: z.string().min(1).max(500).optional(),
    metadata: z.record(z.string(), z.string()).optional(),
    "allowed-tools": z.string().optional(),

    argumentHint: z.string().optional(),
    userInvocable: z.boolean().default(true),
    allowModelInvocation: z.boolean().default(true),
    allowImplicitInvocation: z.boolean().default(true),

    model: ModelSchema.optional(),
    effort: z.enum(EFFORT_LEVELS).optional(),
    isolation: z.enum(SKILL_ISOLATION_MODES).optional(),

    tools: ToolPermissionsSchema.optional(),

    hooks: HooksSchema.optional(),

    paths: z.union([z.string(), z.array(z.string())]).optional(),

    category: z.string().optional(),
    tags: z.array(z.string()).default([]),
    version: z.string().optional(),

    platforms: z
      .object({
        claude: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: ClaudeModelSchema.optional(),
            shell: z.enum(SHELL_TYPES).optional(),
          })
          .optional(),
        opencode: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: OpenCodeModelSchema.optional(),
          })
          .optional(),
        codex: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: CodexModelSchema.optional(),
            displayName: z.string().optional(),
            shortDescription: z.string().optional(),
            iconSmall: z.string().optional(),
            iconLarge: z.string().optional(),
            brandColor: z.string().optional(),
            defaultPrompt: z.string().optional(),
            mcpDependencies: z
              .array(
                z.object({
                  type: z.literal("mcp"),
                  value: z.string(),
                  description: z.string().optional(),
                  transport: z.string().optional(),
                  url: z.string().optional(),
                }),
              )
              .optional(),
          })
          .optional(),
        cursor: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: CursorModelSchema.optional(),
          })
          .optional(),
        forgecode: z
          .looseObject({
            enabled: z.boolean().default(true),
            model: z.string().optional(),
          })
          .optional(),
        antigravity: z.looseObject({ enabled: z.boolean().default(true) }).optional(),
        hermes: z.looseObject({ enabled: z.boolean().default(true) }).optional(),
        devin: z.looseObject({ enabled: z.boolean().default(true) }).optional(),
      })
      .loose()
      .optional(),
  })
  .loose()
  .optional();

export type SkillFrontmatter = z.infer<typeof SkillFrontmatterSchema>;

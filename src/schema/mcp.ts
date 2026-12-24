import { z } from "zod";

import { emptyYamlAsEmptyObject } from "../utils/yaml.js";

export const McpServerSchema = z.object({
  type: z.enum(["local", "remote"]),
  transport: z.enum(["http", "sse"]).optional(),
  url: z.string().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  localFallback: z
    .object({
      command: z.string(),
      args: z.array(z.string()),
    })
    .optional(),
  enabled: z.boolean().optional(),
  disabled: z.boolean().optional(),
  targets: z.array(z.string()).optional(),
});

export const McpConfigSchema = emptyYamlAsEmptyObject(
  z.object({
    servers: z.record(z.string(), McpServerSchema).default({}),
  }),
);

export type McpServer = z.infer<typeof McpServerSchema>;
export type McpConfig = z.infer<typeof McpConfigSchema>;

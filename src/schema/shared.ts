import { z } from "zod";

// A leading `-` would land in option position: `--registry=…` redirects the install the user just approved.
export const PackageNameSchema = z
  .string()
  .regex(/^[^-\s]\S*$/u, "must not start with '-' or contain whitespace, or it would read as a command-line option");

export function knownStringSchema<T extends readonly [string, ...string[]]>(values: T) {
  return z.union([z.enum(values), z.string()]);
}

export const ToolPermissionsSchema = z
  .object({
    read: z.boolean().default(true),
    write: z.boolean().default(false),
    edit: z.boolean().default(false),
    bash: z.boolean().default(false),
    search: z.boolean().default(false),
    browser: z.boolean().default(false),
    agent: z.union([z.boolean(), z.array(z.string())]).optional(),
  })
  .or(z.string());

const HookEntrySchema = z.object({
  matcher: z.string().optional(),
  command: z.string(),
});

export const HooksSchema = z.object({
  PreToolUse: z.array(HookEntrySchema).optional(),
  PostToolUse: z.array(HookEntrySchema).optional(),
  Stop: z.array(z.object({ command: z.string() })).optional(),
});

export type Hooks = z.infer<typeof HooksSchema>;
export type ToolPermissions = z.infer<typeof ToolPermissionsSchema>;

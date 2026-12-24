import { CommandFrontmatterSchema, type CommandFrontmatter } from "../schema.js";
import { ParseError, readMarkdownDir } from "./_shared.js";

export interface ParsedCommand {
  name: string;
  filename: string;
  frontmatter: CommandFrontmatter;
  body: string;
}

export type CommandPlatform = "claude" | "opencode";

export function enabledCommandsFor(
  commands: readonly ParsedCommand[],
  platform: CommandPlatform,
): readonly ParsedCommand[] {
  return commands.filter((c) => c.frontmatter.platforms?.[platform]?.enabled !== false);
}

export function parseCommands(commandsDir: string): readonly ParsedCommand[] {
  const { items, errors } = readMarkdownDir(
    commandsDir,
    CommandFrontmatterSchema,
    "command",
    (name, frontmatter, body, relFile) => ({ name, filename: relFile, frontmatter, body }),
  );
  if (errors.length > 0) throw errors[0] as ParseError;
  return items;
}

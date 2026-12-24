import type { ParsedAgent } from "../parsers/agent.js";
import type { ParsedRule } from "../parsers/rule.js";
import type { ParsedSkill } from "../parsers/skill.js";
import type { Platform } from "../platforms.js";
import type { McpConfig, PermissionsConfig, UlisConfig } from "../schema.js";

export interface FileArtifact {
  readonly path: string;
  readonly contents: string | Buffer;
}

export interface PostEmit {
  readonly rawDirs: readonly string[];
  readonly aliasFiles: readonly string[];
  // Must use the harness's own include syntax (`@AGENTS.md`): a markdown link delivers no instructions.
  readonly aliasContent?: string;
  readonly skillDirs: readonly {
    readonly name: string;
    readonly dir: string;
    readonly extraFrontmatter?: Record<string, unknown>;
    readonly stripKeys?: readonly string[];
  }[];
  readonly skillsDestRelative?: string;
  readonly appendAfterRaw?: readonly { readonly path: string; readonly content: string }[];
  readonly copyDirs?: readonly { readonly src: string; readonly destRelative: string }[];
}

export interface GenerationResult {
  readonly artifacts: readonly FileArtifact[];
  readonly post: PostEmit;
}

export interface ProjectBundle {
  readonly agents: readonly ParsedAgent[];
  readonly skills: readonly ParsedSkill[];
  readonly rules: readonly ParsedRule[];
  readonly mcp: McpConfig;
  readonly permissions: PermissionsConfig | undefined;
  readonly ulisConfig: UlisConfig;
  readonly sourceDir: string;
  readonly sourceDirs?: readonly string[];
}

export type GeneratorFn = (project: ProjectBundle, platform: Platform) => GenerationResult;

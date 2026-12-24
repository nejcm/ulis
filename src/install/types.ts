import type { Logger } from "../build.js";
import type { Platform } from "../platforms.js";
import type { ExtensionsConfig, SkillsConfig } from "../schema.js";
import type { ResolvedPreset } from "../utils/resolve-presets.js";
import type { PreviewInputs } from "./preview.js";

export type Runner = "npx" | "bunx";

export interface InstallContext {
  readonly outputDir: string;
  readonly destBase: string;
  readonly userHome: string;
  readonly globalInstall: boolean;
  readonly backup: boolean;
  readonly prune: boolean;
  readonly timestamp: string;
  readonly extensions: ExtensionsConfig;
  readonly runner: Runner;
  readonly installExtensionsEnabled: boolean;
  readonly logger?: Logger;
}

export interface InstallOptions {
  readonly platforms?: readonly Platform[];
  readonly sourceDir: string;
  readonly sourceLabel?: string;
  readonly remoteSources?: readonly string[];
  // From the resolver's `mode`, never guessed from the path.
  readonly sourceIsRemote?: boolean;
  readonly nonInteractive?: boolean;
  readonly approvedCommands?: readonly string[];
  readonly destBase: string;
  readonly outputDir?: string;
  readonly globalInstall?: boolean;
  readonly backup?: boolean;
  readonly prune?: boolean;
  readonly rebuild?: boolean;
  readonly logger?: Logger;
  readonly userHome?: string;
  readonly presets?: readonly ResolvedPreset[];
  readonly runner?: Runner;
  readonly installExtensions?: boolean;
  readonly installSkills?: boolean;
  readonly signal?: AbortSignal;
}

export interface PresetInstallOptions {
  readonly platforms?: readonly Platform[];
  readonly presets: readonly ResolvedPreset[];
  readonly destBase: string;
  readonly globalInstall?: boolean;
  readonly backup?: boolean;
  readonly prune?: boolean;
  readonly logger?: Logger;
  readonly userHome?: string;
  readonly runner?: Runner;
  readonly installExtensions?: boolean;
  readonly installSkills?: boolean;
  readonly remoteSources?: readonly string[];
  readonly nonInteractive?: boolean;
  readonly approvedCommands?: readonly string[];
  readonly signal?: AbortSignal;
}

export interface AsyncCommandResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

export type SkillInstallLog =
  | { readonly level: "success"; readonly message: string }
  | { readonly level: "warn"; readonly message: string; readonly name: string };

export interface GeneratedInstallOptions {
  readonly outputDir: string;
  readonly destBase: string;
  readonly userHome: string;
  readonly globalInstall: boolean;
  readonly backup: boolean;
  readonly prune: boolean;
  readonly platforms: readonly Platform[];
  readonly skillsConfig: SkillsConfig;
  readonly extensionsConfig: ExtensionsConfig;
  readonly runner: Runner;
  readonly installExtensionsEnabled: boolean;
  readonly installSkillsEnabled: boolean;
  readonly logger: Logger;
  readonly signal?: AbortSignal;
  // Must be the inputs the build sees, not the merged configs above.
  readonly previewInputs: PreviewInputs;
  readonly remoteSources?: readonly string[];
  readonly nonInteractive?: boolean;
  readonly approvedCommands?: readonly string[];
}

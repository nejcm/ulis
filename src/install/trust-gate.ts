import { homedir } from "node:os";
import { resolve } from "node:path";

import type { Logger } from "../build.js";
import { loadExtensions, mergeExtensionsConfigs } from "../parsers/extensions.js";
import { loadSkills, mergeSkillsConfigs } from "../parsers/skills.js";
import { uniquePlatforms, type Platform } from "../platforms.js";
import { UlisConfigSchema } from "../schema.js";
import { loadValidatedConfigFile, presetDiagnostic, type ConfigDiagnosticOptions } from "../utils/config-loader.js";
import type { ResolvedPreset } from "../utils/resolve-presets.js";
import { InstallError } from "./errors.js";
import { logHeader, logInfo, logWarn } from "./log.js";
import { extensionRunnerArgs, skillAgentNames, skillNpxArgs } from "./post-install.js";
import { formatCommandPreview, previewInstalledExecution } from "./preview.js";
import { resolveRunner } from "./runner.js";
import { runtimeDependencies } from "./runtime.js";
import { resolveGlobalInstall } from "./scope.js";
import type { GeneratedInstallOptions, Runner as InstallRunner } from "./types.js";

type RemoteCommandPlan = Pick<
  GeneratedInstallOptions,
  | "platforms"
  | "skillsConfig"
  | "extensionsConfig"
  | "previewInputs"
  | "runner"
  | "globalInstall"
  | "installExtensionsEnabled"
  | "installSkillsEnabled"
>;

type RemoteGateOptions = {
  readonly plan: RemoteCommandPlan;
  readonly logger: Logger;
  readonly remoteSources?: readonly string[];
  readonly nonInteractive?: boolean;
  readonly approvedCommands?: readonly string[];
};

export function planRemoteCommands(options: {
  readonly sourceDir?: string;
  readonly presets?: readonly ResolvedPreset[];
  readonly platforms: readonly Platform[];
  readonly destBase: string;
  readonly userHome?: string;
  readonly globalInstall?: boolean;
  readonly runner?: InstallRunner;
  readonly installExtensions?: boolean;
  readonly installSkills?: boolean;
}): readonly string[] {
  const destBase = resolve(options.destBase);
  const userHome = resolve(options.userHome ?? homedir());
  const layers: readonly Required<ConfigDiagnosticOptions>[] = [
    ...(options.presets ?? []).map((preset) => presetDiagnostic(preset)),
    ...(options.sourceDir ? [{ source: "base", sourceDir: options.sourceDir }] : []),
  ];
  const ulisConfig = options.sourceDir
    ? loadValidatedConfigFile({
        dir: options.sourceDir,
        baseName: "config",
        schema: UlisConfigSchema,
        defaultValue: { version: 1, name: "ulis" },
      })
    : undefined;

  return renderCommandPlan({
    platforms: uniquePlatforms(options.platforms),
    skillsConfig: mergeSkillsConfigs(layers.map((layer) => loadSkills(layer.sourceDir, layer))),
    extensionsConfig: mergeExtensionsConfigs(layers.map((layer) => loadExtensions(layer.sourceDir, layer))),
    previewInputs: {
      sourceDir: options.sourceDir,
      presets: options.presets ?? [],
      platforms: uniquePlatforms(options.platforms),
      destBase,
      userHome,
    },
    runner: resolveRunner({ cliFlag: options.runner, configValue: ulisConfig?.runner }),
    globalInstall: resolveGlobalInstall({ ...options, destBase, userHome }),
    installExtensionsEnabled: options.installExtensions ?? true,
    installSkillsEnabled: options.installSkills ?? true,
  });
}

function renderCommandPlan(options: RemoteCommandPlan): string[] {
  const installs = previewInstalledExecution(options.previewInputs);
  const commands: string[][] = [];
  if (options.installSkillsEnabled) {
    for (const platform of options.platforms) {
      const agentNames = skillAgentNames(platform, []);
      if (agentNames.length === 0) continue;
      for (const skill of options.skillsConfig[platform]?.skills ?? []) {
        commands.push(["npx", ...skillNpxArgs(skill, ["-a", ...agentNames], options.globalInstall)]);
      }
    }
    const agentNames = skillAgentNames("*", options.platforms);
    if (agentNames.length > 0) {
      for (const skill of options.skillsConfig["*"]?.skills ?? []) {
        commands.push(["npx", ...skillNpxArgs(skill, ["-a", ...agentNames], options.globalInstall)]);
      }
    }
  }
  if (options.installExtensionsEnabled) {
    for (const platform of [...options.platforms, "*" as const]) {
      for (const extension of options.extensionsConfig[platform]?.extensions ?? []) {
        commands.push([options.runner, ...extensionRunnerArgs(extension)]);
      }
    }
  }
  return [...installs, ...commands.map((argv) => formatCommandPreview(argv))];
}

export async function confirmRemoteCommands(options: RemoteGateOptions): Promise<readonly string[] | false> {
  const remoteSources = options.remoteSources ?? [];
  if (remoteSources.length === 0) return [];
  // No early exit on an empty plan: the install still writes files this planner may not recognise.
  const commands = renderCommandPlan(options.plan);

  if (options.approvedCommands) {
    if (commandsMatch(options.approvedCommands, commands)) return commands;
    logWarn(options.logger, "Commands changed since they were reviewed:");
    for (const command of commands) logInfo(options.logger, `  ${command}`);
    throw new InstallError("Refusing to run remote commands that differ from the ones reviewed. Review them again.");
  }

  logHeader(options.logger, "Remote Source Commands");
  for (const url of remoteSources) logInfo(options.logger, `From ${url}`);
  for (const command of commands) logInfo(options.logger, `  ${command}`);
  if (commands.length > 0) {
    if (options.nonInteractive) return commands;
    return (await runtimeDependencies.confirm("Run these commands?")) && commands;
  }

  // Logged before the `-y` return, as an unattended run has only the log. Never claim there is nothing to run.
  logInfo(options.logger, "  Nothing here was recognised as executable - which is not a guarantee.");
  logInfo(options.logger, `  Its files will still be installed for: ${options.plan.platforms.join(", ")}.`);
  if (options.nonInteractive) return commands;
  return (await runtimeDependencies.confirm("Install from this remote source?")) && commands;
}

function commandsMatch(approved: readonly string[], planned: readonly string[]): boolean {
  // Display order matters for consent. Spawn groups follow it; concurrent skills within a group may not.
  return approved.length === planned.length && approved.every((command, index) => command === planned[index]);
}

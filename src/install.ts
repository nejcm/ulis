import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { analyzePresets, runBuild, type Logger } from "./build.js";
import { ULIS_GENERATED_DIRNAME, ULIS_PROVENANCE_FILENAME } from "./config.js";
import { generate, writeResult } from "./generators/index.js";
import { loadDotEnv } from "./install/dotenv.js";
import { InstallError } from "./install/errors.js";
import { logHeader, logInfo, logWarn } from "./install/log.js";
import {
  preflightOwnership,
  reconcileOwnership,
  recordPartialOwnership,
  type PlatformOwnership,
} from "./install/manifest.js";
import {
  installAntigravity,
  installHermes,
  installClaude,
  installCodex,
  installCursor,
  installDevin,
  installForgecode,
  installOpencode,
} from "./install/platforms.js";
import { installExtensions, installSkills, runPlatformExtensions } from "./install/post-install.js";
import type { PreviewInputs } from "./install/preview.js";
import { makeTimestamp, resolveRunner } from "./install/runner.js";
import { resolveGlobalInstall } from "./install/scope.js";
import { confirmRemoteCommands } from "./install/trust-gate.js";
import type { GeneratedInstallOptions, InstallContext, InstallOptions, PresetInstallOptions } from "./install/types.js";
import { loadExtensions, mergeExtensionsConfigs } from "./parsers/extensions.js";
import { loadSkills, mergeSkillsConfigs } from "./parsers/skills.js";
import { PLATFORMS, uniquePlatforms, type Platform } from "./platforms.js";
import { UlisConfigSchema } from "./schema.js";
import { loadValidatedConfigFile, presetDiagnostic } from "./utils/config-loader.js";
import { throwIfAborted, yieldToEventLoop } from "./utils/interrupt.js";
import { logger as defaultLogger } from "./utils/logger.js";
import { legacyRootRecordPath, readRecordedRemoteSources } from "./utils/provenance.js";

export type { Runner } from "./install/types.js";

export async function runInstall(options: InstallOptions): Promise<readonly Platform[]> {
  const logger = options.logger ?? defaultLogger;
  const sourceDir = resolve(options.sourceDir);
  const destBase = resolve(options.destBase);
  const outputDir = resolve(options.outputDir ?? join(sourceDir, ULIS_GENERATED_DIRNAME));
  const platforms = options.platforms ? uniquePlatforms(options.platforms) : [...PLATFORMS];
  const userHome = resolve(options.userHome ?? homedir());
  const globalInstall = resolveGlobalInstall({ ...options, destBase, userHome });
  const backup = options.backup ?? false;
  const prune = options.prune ?? true;
  // A remote source always rebuilds: the trust gate never looked at a committed `generated/` tree.
  const remoteInTheMix = (options.remoteSources?.length ?? 0) > 0;
  const rebuild = remoteInTheMix || (options.rebuild ?? false);

  // No clone is left to rebuild or preview here, so refuse platforms last built from a remote source.
  if (!rebuild) {
    const legacyPath = legacyRootRecordPath(outputDir);
    if (existsSync(legacyPath)) {
      throw new InstallError(
        `The generated tree at ${outputDir} carries a provenance record from a pre-release build of ULIS, which recorded provenance for the whole tree rather than per platform. ` +
          "Run a full `ulis build` (no --target) to regenerate it, then retry.",
      );
    }

    const recordedRemoteSources = readRecordedRemoteSources(outputDir, platforms);
    if (recordedRemoteSources.length > 0) {
      const recordedPlatforms = platforms.filter((platform) =>
        existsSync(join(outputDir, platform, ULIS_PROVENANCE_FILENAME)),
      );
      throw new InstallError(
        `This generated tree was built from ${recordedRemoteSources.join(", ")}; re-run ` +
          `\`ulis install --preset ${recordedRemoteSources.join(",")}\` so the commands can be reviewed against a fresh build. ` +
          `Recorded for: ${recordedPlatforms.join(", ")}.`,
      );
    }
  }

  // The TUI installs in-process, so keys added from a `.env` must not outlive this run.
  const preexistingEnvKeys = new Set(Object.keys(process.env));

  try {
    // Inside the `try`: the first call can have added keys before the second one throws.
    loadDotEnv(destBase);
    const sourceIsRemote = options.sourceIsRemote ?? false;
    if (!sourceIsRemote) {
      loadDotEnv(sourceDir, process.env, { untrusted: (options.remoteSources?.length ?? 0) > 0 });
    }

    logHeader(logger, `ULIS Install (${process.platform === "win32" ? "Windows" : "Linux/macOS"})`);
    logInfo(logger, `Source: ${options.sourceLabel ?? sourceDir}`);
    if (sourceIsRemote) {
      logInfo(logger, "Skipped the source tree's .env: a remote source's .env is never read.");
    }
    logInfo(logger, `Output (generated): ${outputDir}`);
    logInfo(logger, `Destination base: ${destBase}`);
    logInfo(logger, `Platforms: ${platforms.join(", ")}`);

    if (platforms.length === 0) {
      logWarn(logger, "No platforms selected. Nothing to install.");
      return [];
    }

    const skillsConfig = mergeSkillsConfigs([
      ...(options.presets ?? []).map((preset) => loadSkills(preset.dir, presetDiagnostic(preset))),
      loadSkills(sourceDir, { source: "base", sourceDir }),
    ]);
    const extensionsConfig = mergeExtensionsConfigs([
      ...(options.presets ?? []).map((preset) => loadExtensions(preset.dir, presetDiagnostic(preset))),
      loadExtensions(sourceDir, { source: "base", sourceDir }),
    ]);

    const installExtensionsEnabled = options.installExtensions ?? true;
    const installSkillsEnabled = options.installSkills ?? true;
    const ulisConfig = loadValidatedConfigFile({
      dir: sourceDir,
      baseName: "config",
      schema: UlisConfigSchema,
      defaultValue: { version: 1, name: "ulis" },
    });
    const runner = resolveRunner({ cliFlag: options.runner, configValue: ulisConfig.runner });
    const previewInputs: PreviewInputs = { sourceDir, presets: options.presets ?? [], platforms, destBase, userHome };

    // Before the build, which writes remote-authored files into the user's own source tree.
    let approvedCommands = options.approvedCommands;
    if (remoteInTheMix) {
      throwIfAborted(options.signal);
      const approved = await confirmRemoteCommands({
        plan: {
          platforms,
          skillsConfig,
          extensionsConfig,
          previewInputs,
          runner,
          globalInstall,
          installExtensionsEnabled,
          installSkillsEnabled,
        },
        logger,
        remoteSources: options.remoteSources,
        nonInteractive: options.nonInteractive,
        approvedCommands: options.approvedCommands,
      });
      if (approved === false) {
        logWarn(logger, "Declined. Nothing from the remote source was installed.");
        return [];
      }
      approvedCommands = approved;
    }

    const missingBuildOutputs = platforms.some((platform) => !existsSync(join(outputDir, platform)));
    if (rebuild || missingBuildOutputs) {
      logWarn(
        logger,
        !rebuild
          ? "Missing generated output. Running build."
          : remoteInTheMix && options.rebuild === false
            ? "Rebuilding generated configs before install: a remote source cannot skip the build, because the trust gate previews what the build produces."
            : "Rebuilding generated configs before install.",
      );
      runBuild({ targets: platforms, sourceDir, outputDir, logger, presets: options.presets });
    }

    const failureCount = await installGeneratedOutput({
      outputDir,
      destBase,
      userHome,
      globalInstall,
      backup,
      prune,
      platforms,
      skillsConfig,
      extensionsConfig,
      previewInputs,
      runner,
      installExtensionsEnabled,
      installSkillsEnabled,
      logger,
      remoteSources: options.remoteSources,
      nonInteractive: options.nonInteractive,
      approvedCommands,
      signal: options.signal,
    });

    if (failureCount === false) return [];
    if (failureCount > 0) {
      throw new InstallError(
        `${failureCount} external skill or extension command${failureCount === 1 ? "" : "s"} failed.`,
      );
    }
    logHeader(logger, "Installation Complete");
    return platforms;
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!preexistingEnvKeys.has(key)) delete process.env[key];
    }
  }
}

export async function runPresetInstall(options: PresetInstallOptions): Promise<readonly Platform[]> {
  const logger = options.logger ?? defaultLogger;
  const presets = options.presets;
  if (presets.length === 0) {
    throw new Error("Select at least one preset to install.");
  }

  const destBase = resolve(options.destBase);
  const platforms = options.platforms ? uniquePlatforms(options.platforms) : [...PLATFORMS];
  const userHome = resolve(options.userHome ?? homedir());
  const globalInstall = resolveGlobalInstall({ ...options, destBase, userHome });
  const backup = options.backup ?? false;
  const prune = options.prune ?? true;
  const installExtensionsEnabled = options.installExtensions ?? true;
  const installSkillsEnabled = options.installSkills ?? true;
  const runner = resolveRunner({ cliFlag: options.runner });
  const tempRoot = mkdtempSync(join(tmpdir(), "ulis-preset-install-"));
  const outputDir = join(tempRoot, ULIS_GENERATED_DIRNAME);
  const preexistingEnvKeys = new Set(Object.keys(process.env));

  try {
    loadDotEnv(destBase);

    logHeader(logger, `ULIS Preset Install (${process.platform === "win32" ? "Windows" : "Linux/macOS"})`);
    logInfo(logger, `Presets: ${presets.map((preset) => preset.name).join(", ")}`);
    logInfo(logger, `Output (temporary): ${outputDir}`);
    logInfo(logger, `Destination base: ${destBase}`);
    logInfo(logger, `Platforms: ${platforms.join(", ")}`);

    if (platforms.length === 0) {
      logWarn(logger, "No platforms selected. Nothing to install.");
      return [];
    }

    throwIfAborted(options.signal);
    const analysis = analyzePresets({ presets, logger });
    const remoteUrls = presets.flatMap((preset) => (preset.remoteUrl ? [preset.remoteUrl] : []));
    for (const target of platforms) {
      await yieldToEventLoop();
      throwIfAborted(options.signal);
      const outDir = join(outputDir, target);
      const result = generate(target, analysis.project);
      if (!result) throw new Error(`No generator registered for platform: ${target}`);
      writeResult(result, outDir, target, logger, remoteUrls);
    }

    throwIfAborted(options.signal);
    const skillsConfig = mergeSkillsConfigs(presets.map((preset) => loadSkills(preset.dir, presetDiagnostic(preset))));
    const extensionsConfig = mergeExtensionsConfigs(
      presets.map((preset) => loadExtensions(preset.dir, presetDiagnostic(preset))),
    );

    const failureCount = await installGeneratedOutput({
      outputDir,
      destBase,
      userHome,
      globalInstall,
      backup,
      prune,
      platforms,
      skillsConfig,
      extensionsConfig,
      previewInputs: { presets, platforms, destBase, userHome },
      runner,
      installExtensionsEnabled,
      installSkillsEnabled,
      logger,
      remoteSources: options.remoteSources,
      nonInteractive: options.nonInteractive,
      approvedCommands: options.approvedCommands,
      signal: options.signal,
    });

    throwIfAborted(options.signal);
    if (failureCount === false) return [];
    if (failureCount > 0) {
      throw new InstallError(
        `${failureCount} external skill or extension command${failureCount === 1 ? "" : "s"} failed.`,
      );
    }
    logHeader(logger, "Preset Installation Complete");
    return platforms;
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
    for (const key of Object.keys(process.env)) {
      if (!preexistingEnvKeys.has(key)) delete process.env[key];
    }
  }
}

/** Returns false when the trust gate was declined, otherwise the failed post-install command count. */
async function installGeneratedOutput(options: GeneratedInstallOptions): Promise<number | false> {
  throwIfAborted(options.signal);
  // Before any write: the host agent runs some of the installed files on its own.
  if (
    !(await confirmRemoteCommands({
      plan: {
        platforms: options.platforms,
        skillsConfig: options.skillsConfig,
        extensionsConfig: options.extensionsConfig,
        previewInputs: options.previewInputs,
        runner: options.runner,
        globalInstall: options.globalInstall,
        installExtensionsEnabled: options.installExtensionsEnabled,
        installSkillsEnabled: options.installSkillsEnabled,
      },
      logger: options.logger,
      remoteSources: options.remoteSources,
      nonInteractive: options.nonInteractive,
      approvedCommands: options.approvedCommands,
    }))
  ) {
    logWarn(options.logger, "Declined. Nothing from the remote source was installed.");
    return false;
  }

  const timestamp = makeTimestamp();
  const ownership = preflightOwnership(
    options.platforms,
    options.outputDir,
    options.destBase,
    options.userHome,
    options.prune,
  );
  const context: InstallContext = {
    outputDir: options.outputDir,
    destBase: options.destBase,
    userHome: options.userHome,
    globalInstall: options.globalInstall,
    backup: options.backup,
    prune: options.prune,
    timestamp,
    extensions: options.extensionsConfig,
    runner: options.runner,
    installExtensionsEnabled: options.installExtensionsEnabled,
    logger: options.logger,
  };

  const installed: Platform[] = [];
  const failures: { readonly platform: Platform; readonly error: unknown }[] = [];
  const failedSkills: string[] = [];
  const failedExtensions: string[] = [];
  try {
    for (const platform of options.platforms) {
      await yieldToEventLoop();
      throwIfAborted(options.signal, failures[0]?.error);
      const platformOwnership = ownership.get(platform);
      if (!platformOwnership) throw new InstallError(`Missing ownership preflight data for ${platform}`);
      const written = new Set<string>();
      const onWritten = (relativePath: string) => written.add(relativePath);
      try {
        switch (platform) {
          case "opencode":
            await installOpencode(context, platformOwnership, onWritten);
            break;
          case "claude":
            await installClaude(context, platformOwnership, onWritten);
            break;
          case "codex":
            await installCodex(context, platformOwnership, onWritten);
            break;
          case "cursor":
            await installCursor(context, platformOwnership, onWritten);
            break;
          case "forgecode":
            await installForgecode(context, platformOwnership, onWritten);
            break;
          case "antigravity":
            await installAntigravity(context, platformOwnership, onWritten);
            break;
          case "hermes":
            await installHermes(context, platformOwnership, onWritten);
            break;
          case "devin":
            await installDevin(context, platformOwnership, onWritten);
            break;
          default: {
            const unhandled: never = platform;
            throw new InstallError(`No installer registered for ${String(unhandled)}`);
          }
        }
        reconcileOwnership(platform, platformOwnership, context.prune, context.logger);
        installed.push(platform);
      } catch (error) {
        recordWrittenOwnership(platform, platformOwnership, written, context.logger);
        throwIfAborted(options.signal, failures[0]?.error ?? error);
        failures.push({ platform, error });
      }
    }
    throwIfAborted(options.signal, failures[0]?.error);
    if (failures.length > 0) throw failures[0]!.error;

    if (options.installSkillsEnabled) {
      for (const platform of options.platforms) {
        throwIfAborted(options.signal);
        const platformSkills = options.skillsConfig[platform]?.skills ?? [];
        if (platformSkills.length > 0) {
          failedSkills.push(
            ...(await installSkills(
              platformSkills,
              platform,
              options.destBase,
              options.globalInstall,
              options.logger,
              [],
              options.signal,
            )),
          );
        }
      }

      const allSkills = options.skillsConfig["*"]?.skills ?? [];
      if (allSkills.length > 0) {
        logHeader(options.logger, "Installing External Skills");
        failedSkills.push(
          ...(await installSkills(
            allSkills,
            "*",
            options.destBase,
            options.globalInstall,
            options.logger,
            options.platforms,
            options.signal,
          )),
        );
      }
    }

    if (options.installExtensionsEnabled) {
      for (const platform of options.platforms) {
        throwIfAborted(options.signal);
        failedExtensions.push(...(await runPlatformExtensions(context, platform, options.signal)));
      }

      const allExtensions = options.extensionsConfig["*"]?.extensions ?? [];
      if (allExtensions.length > 0) {
        logHeader(options.logger, "Installing Extensions");
        failedExtensions.push(
          ...(await installExtensions(
            allExtensions,
            "*",
            options.destBase,
            options.runner,
            options.logger,
            options.signal,
          )),
        );
      }
    }
    return failedSkills.length + failedExtensions.length;
  } finally {
    if (installed.length > 0 || failures.length > 0) {
      const summary = `Install summary — installed: [${installed.join(", ")}]${
        failures.length > 0 ? `, failed: [${failures.map(({ platform }) => platform).join(", ")}]` : ""
      }${failedSkills.length > 0 ? `, failed external skills: [${failedSkills.join(", ")}]` : ""}${
        failedExtensions.length > 0 ? `, failed extensions: [${failedExtensions.join(", ")}]` : ""
      }`;
      if (failures.length + failedSkills.length + failedExtensions.length > 0) logWarn(options.logger, summary);
      else logInfo(options.logger, summary);
    }
  }
}

/** Best-effort: a failure here must not hide the install error that got us here. */
function recordWrittenOwnership(
  platform: Platform,
  ownership: PlatformOwnership,
  written: ReadonlySet<string>,
  logger: Logger | undefined,
): void {
  try {
    recordPartialOwnership(platform, ownership, written, logger);
  } catch (error) {
    logWarn(logger, `[ownership] ${platform}: could not record the entries the failed install wrote: ${String(error)}`);
  }
}

export { __test } from "./install/runtime.js";

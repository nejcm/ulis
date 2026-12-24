import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { toPlatformSkillMarkdown } from "./skill-frontmatter.js";

export function ensureDir(dirPath: string): void {
  mkdirSync(dirPath, { recursive: true });
}

export function writeFile(filePath: string, content: string): void {
  ensureDir(dirname(filePath));
  writeFileSync(filePath, content, "utf-8");
}

export function readFile(filePath: string): string {
  return readFileSync(filePath, "utf-8");
}

export function fileExists(filePath: string): boolean {
  return existsSync(filePath);
}

export function copyDir(src: string, dest: string, shouldCopy?: (relativePath: string) => boolean): void {
  ensureDir(dest);
  cpSync(src, dest, {
    recursive: true,
    filter: shouldCopy ? (source) => source === src || shouldCopy(relative(src, source)) : undefined,
  });
}

export function cleanDir(dirPath: string): void {
  rmSync(dirPath, { recursive: true, force: true });
  ensureDir(dirPath);
}

export function writeAgentsAliases(outDir: string, aliases: readonly string[], content: string): readonly string[] {
  const agentsPath = join(outDir, "AGENTS.md");
  if (!existsSync(agentsPath)) return [];
  const written: string[] = [];
  for (const alias of aliases) {
    const aliasPath = join(outDir, alias);
    if (existsSync(aliasPath)) continue;
    writeFile(aliasPath, content);
    written.push(alias);
  }
  return written;
}

export function copySkillDirs(
  skills: ReadonlyArray<{
    readonly name: string;
    readonly dir: string;
    readonly extraFrontmatter?: Record<string, unknown>;
    readonly stripKeys?: readonly string[];
  }>,
  outSkillsDir: string,
): void {
  for (const skill of skills) {
    const destDir = join(outSkillsDir, skill.name);
    copyDir(skill.dir, destDir);
    const skillMdPath = join(destDir, "SKILL.md");
    if (existsSync(skillMdPath)) {
      const content = toPlatformSkillMarkdown(readFile(skillMdPath), skill.extraFrontmatter, skill.stripKeys);
      writeFile(skillMdPath, content + "\n");
    }
  }
}

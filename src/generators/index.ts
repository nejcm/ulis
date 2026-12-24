import type { Platform } from "../platforms.js";
import { generateAntigravity } from "./platforms/antigravity/index.js";
import { generateClaude } from "./platforms/claude/index.js";
import { generateCodex } from "./platforms/codex/index.js";
import { generateCursor } from "./platforms/cursor/index.js";
import { generateDevin } from "./platforms/devin/index.js";
import { generateForgecode } from "./platforms/forgecode/index.js";
import { generateHermes } from "./platforms/hermes/index.js";
import { generateOpencode } from "./platforms/opencode/index.js";
import type { GenerationResult, ProjectBundle } from "./types.js";

export type { FileArtifact, GenerationResult, PostEmit, ProjectBundle } from "./types.js";
export { writeResult } from "./writer.js";

const GENERATORS: Record<Platform, (p: ProjectBundle) => GenerationResult> = {
  claude: generateClaude,
  codex: generateCodex,
  cursor: generateCursor,
  forgecode: generateForgecode,
  opencode: generateOpencode,
  antigravity: generateAntigravity,
  hermes: generateHermes,
  devin: generateDevin,
};

export function generate(platform: Platform, project: ProjectBundle): GenerationResult | undefined {
  const fn = GENERATORS[platform];
  return fn ? fn(project) : undefined;
}

export function hasNewGenerator(platform: Platform): boolean {
  return platform in GENERATORS;
}

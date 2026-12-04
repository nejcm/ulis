import { describe, expect, it } from "bun:test";
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { PLATFORM_LABELS, PLATFORMS } from "../src/platforms.js";
import tsupConfig from "../tsup.config.js";
import { GOLDEN_ARTIFACTS } from "./golden-artifacts.js";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  description: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

function sourceFiles(dir: string): string[] {
  return readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
    .filter((file) => /\.ts$/.test(file) && !/\.test\.ts$/.test(file))
    .map((file) => join(dir, file));
}

describe("agent instruction files", () => {
  // AGENTS.md is the single instruction file; other harnesses get symlinks, never copies.
  it("CLAUDE.md and harness skill dirs are symlinks into AGENTS.md / .agents/", () => {
    if (existsSync(join(root, "CLAUDE.md"))) expect(readlinkSync(join(root, "CLAUDE.md"))).toBe("AGENTS.md");
    for (const harness of [".claude", ".codex", ".cursor"]) {
      const dir = join(root, harness, "skills");
      for (const name of existsSync(dir) ? readdirSync(dir) : []) {
        expect(lstatSync(join(dir, name)).isSymbolicLink()).toBe(true);
        expect(readlinkSync(join(dir, name))).toBe(`../../.agents/${name}`);
      }
    }
  });
});

describe("CLI docs", () => {
  it("docs/CLI.md documents every flag, including each toggle's off-switch", () => {
    const flags = [...read("src/cli.ts").matchAll(/\.option\(\s*"[^"]*?(--[a-z-]+)/g)].map((m) => m[1]!);
    const docs = read("docs/CLI.md");
    expect(flags.length).toBeGreaterThan(0);
    expect([...new Set(flags)].filter((flag) => !docs.includes(flag))).toEqual([]);
  });
});

describe("dependencies", () => {
  // Adding a runtime dependency means editing this list; justify it in the commit.
  it("runtime dependency list is closed", () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "@decimalturn/toml-patch",
      "@opentui/core",
      "cac",
      "gray-matter",
      "smol-toml",
      "ts-deepmerge",
      "yaml",
      "zod",
    ]);
  });

  // v3-shaped: emits empty schemas for zod v4. Use z.toJSONSchema(schema, { target: "draft-7" }).
  it("never uses zod-to-json-schema", () => {
    expect({ ...pkg.dependencies, ...pkg.devDependencies }).not.toHaveProperty("zod-to-json-schema");
    const offenders = sourceFiles("src").filter((file) => read(file).includes("zod-to-json-schema"));
    expect(offenders).toEqual([]);
  });
});

describe("bundle", () => {
  it("keeps @opentui/core external in every tsup entry", () => {
    const entries = Array.isArray(tsupConfig) ? tsupConfig : [tsupConfig];
    for (const entry of entries as { external?: string[] }[]) expect(entry.external).toContain("@opentui/core");
  });
});

describe("determinism", () => {
  it("generators never read the clock or randomness", () => {
    const clock = /\bDate\.now\(|new Date\(|Math\.random\(|randomUUID\(/;
    const offenders = sourceFiles("src/generators").filter((file) => clock.test(read(file)));
    expect(offenders).toEqual([]);
  });
});

describe("every platform reaches every surface", () => {
  const spec = read("docs/SPEC.md");
  const matrixHeader = spec.split("\n").find((line) => line.startsWith("| Feature")) ?? "";
  const surfaces: [string, (p: (typeof PLATFORMS)[number]) => boolean][] = [
    ["tests/golden-artifacts.ts", (p) => p in GOLDEN_ARTIFACTS],
    ["docs/SPEC.md capability matrix", (p) => matrixHeader.includes(PLATFORM_LABELS[p])],
    ["README.md", (p) => read("README.md").includes(PLATFORM_LABELS[p])],
    ["package.json description", (p) => pkg.description.includes(PLATFORM_LABELS[p])],
  ];
  it.each(surfaces)("%s", (_surface, covers) => {
    expect(PLATFORMS.filter((p) => !covers(p))).toEqual([]);
  });
});

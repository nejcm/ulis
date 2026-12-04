---
name: add-platform
description: Checklist for adding a new ULIS platform target or adapter. Use this whenever the user wants to add support for a new tool, register a new build target, add a new generator/install path, extend `PLATFORMS`, wire a new platform through build or install, or asks how to add another Claude/Cursor/Codex-style output to this repository.
category: workflow
---

# Add Platform Target

## Find the touchpoints

Add the id to `PLATFORMS` in `src/platforms.ts`, then let `bun run lint` and `bun test` list what is missing: the generator and installer registries are exhaustive over `Platform`, and `tests/repo-invariants.test.ts` checks golden artifacts, the SPEC capability matrix, README and `package.json`. For everything else, grep for an existing platform id with an external name (`hermes`, `hermes-agent`) across `src/`, `example/`, `docs/`, `skills/`, and `tests/` — each hit is a candidate. Copy the closest existing adapter rather than inventing a pattern. Regenerate `tui.svg` (`bun run gen:screenshot`); CI fails when it is stale.

The checks do not catch these; walk each one:

- **Schema and parser unions.** `src/schema/{skill,extensions,permissions,mcp}.ts`, `src/parsers/{skill,rule}.ts`, `src/utils/env-var.ts`, `src/utils/tool-mapper.ts`. Per surface, decide supported or deliberately omitted; never omitted by accident.
- **Trust preview** (`src/install/preview.ts`). It walks the generated output for `command`, `url`/`serverUrl` and exec settings, and skips configs inactive in the install scope (`scope` in `PRESERVED_NATIVE_CONFIGS`). A native MCP shape that spells its command differently, or a wrong `scope`, silently drops it. Add a `src/install/preview.test.ts` case showing the target's MCP command in each scope it writes, and absent where it does not.
- **External skills.** `SKILL_PLATFORM_AGENT_NAMES` in `src/install/post-install.ts`; test both the `"*"` section and an explicit `<target>` section of `skills.yaml`.
- **Frontmatter.** Pass `stripKeys` for canonical skill frontmatter the target rejects or misreads (Hermes drops `model`, Devin `model` and `allowed-tools`).
- **Shared install tests.** Every test that iterates `PLATFORMS` (MCP ownership, native config, trust gate) must cover the target; a scope where it writes no MCP config needs an explicit branch, not a skipped assertion.
- **Hit every surface.** Review the other adapters for deliberate vs accidental asymmetry; put cross-platform behavior in `src/generators/shared/` and `writer.ts` first; settle merge vs copy and manifest ownership in `src/install/platforms.ts` and `src/install.ts`; add `example/raw/<target>/` and per-target keys in `example/*.yaml` where they apply; hand-edit `tests/golden-artifacts.ts`; write the adapter section in `docs/SPEC.md`.
- **Docs and examples.** `docs/CLI.md` (`--target` list, `--global` paths), `docs/guide/`, `skills/ulis/`, `CHANGELOG.md` Unreleased (including behavior changes on other platforms), `CONTEXT.md` for a new term, the platform doc links below, and `bun run gen:reference` if a schema changed. Then `bun run build && node dist/cli.js build --source example` and read the output.

## Research before code

Every mapping must trace to the tool's official docs, or be listed as unverified. Write a capability table first: one row per ULIS feature, with native path, native format, and the doc URL.

- Read the doc pages, not summaries (`curl -L --compressed` helps on some sites).
- Confirm the runtime meaning of each value, not only its shape: an Antigravity subagent with `tools: []` has no tools, and an unknown tool name can hang it.
- Confirm global and project paths separately, including legacy fallbacks, and whether a native config exists in both scopes (Hermes `config.yaml` is global-only).
- Check whether the tool interpolates `${VAR}` itself; if not, warn at build.
- Check who owns each native config file. If the tool rewrites it (`hermes config set`), ULIS overlays only its own keys and registers the file in `PRESERVED_NATIVE_CONFIGS`.
- The skills CLI agent name comes from `vercel-labs/skills` `src/agents.ts` and often differs from the platform id.
- Does the destination overlap another tool's (Antigravity's `.agents/skills/`)?

"No target" is a valid outcome (Zed): record the reasoning in `docs/SPEC.md` and `README.md`. If expected behavior is unclear, ask first.

## Capability mismatches

- Emit the closest faithful native form; never a fake mapping.
- When output drops or changes behavior (a dropped tool, an omitted MCP reference), a generated-file comment is not enough: add a build warning in `src/validators/` (pattern: `mcp-placeholders.ts`).
- If a field's native shape is undocumented, omit it and warn; let users pass the native form through `platforms.<target>.<field>`.

## Install safety

- Merged native configs (`settings.json`, `config.toml`, `mcp_config.json`, `config.yaml`) are never root entries.
- Wire root-entry pruning like the existing installers (`pruneExtraNames`, `previouslyManagedRootEntries`, `currentManagedRootEntries`). A two-pass install (ForgeCode) defers the sweep until both passes succeed and must not inherit the other pass's `namedDirectories`.
- Leave an unchanged re-serialised YAML file byte-identical; warn when comments are dropped.
- Install tests, temp dirs only, must prove: unmanaged files survive, a failed copy deletes nothing it was not blocked by, `--no-prune` keeps stale entries, preserved native config values survive (assert values), both scopes.
- A new test must fail without the change it covers.

## Verify against the docs and the real tool

Re-read each cited doc page against the generated `example/` output, not your notes: keys, enums, separators (Antigravity `globs` is `"*.ts, *.tsx"`), limits, install paths, and every documented key ULIS can fill. Docs are not enough — Antigravity and Devin `globs` both passed a docs check and were wrong. If the tool can parse its config without login (`devin rules list`), install it with `HOME`/`XDG_*` pointing at a scratch dir, run `bun run dev:install` (and `-- --global`), and load each scope in the tool.

Anything not verified goes in the PR body under "Not verified" with the doc URL. Get an independent review from another model family; when a fix round touches install code, have it compare every `copyPlatformContents` option per pass against the base commit.

## Platform docs

Claude Code https://code.claude.com/docs/en/overview · Codex https://developers.openai.com/codex · OpenCode https://opencode.ai/docs · Cursor https://cursor.com/docs · Forge Code https://forgecode.dev/docs/ · Antigravity https://antigravity.google/docs · Hermes Agent https://hermes-agent.nousresearch.com/docs · Devin https://docs.devin.ai/cli

# Devin platform target

Add `devin` as the eighth ULIS platform, generating native config for **Devin Local** (Devin Desktop's agent) and Devin CLI. They share one harness and one file layout: "every customization uses the Devin CLI format and discovery" ([customizations](https://docs.devin.ai/desktop/devin-local/customizations)).

Cloud Devin gets no output of its own. It reads skills from `.agents|.devin|.claude|.cursor|.codex|…/skills/` and `AGENTS.md` in cloned repos, and keeps everything else in its web UI ([skills](https://docs.devin.ai/product-guides/skills)). Record this in `docs/SPEC.md` and `README.md`.

Cascade is retired ("Devin Desktop no longer starts new Cascade conversations", [cascade](https://docs.devin.ai/desktop/cascade)), so Windsurf workflows, memories and `~/.codeium/` paths are out of scope.

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Id `devin`, label "Devin", description "Generate Devin skills, subagents, rules, and MCP config". Appended last in `PLATFORMS`. Skills CLI agent name `devin` (`vercel-labs/skills` `src/agents.ts`).                                                                                     |
| D2  | Writes only `.devin/` (project) and the Devin global dirs. Never `.agents/`, which Antigravity owns in project scope.                                                                                                                                                                     |
| D3  | Global rules go to `~/.devin/rules/` through a second install pass (ForgeCode precedent). Everything else global goes to `~/.config/devin/`.                                                                                                                                              |
| D4  | Rules reuse the Antigravity mapping: flattened names, `trigger` mapping, `globs` joined with `", "`. `.devin/global_rules.md` is never written. No size warning, because none is documented.                                                                                              |
| D5  | Canonical commands are not emitted, matching codex/cursor/forgecode/antigravity/hermes. Skills are Devin's slash commands.                                                                                                                                                                |
| D6  | Subagents use only documented tool names. An all-false or unmappable list emits no `allowed-tools`, and the build warns. Canonical `model` is dropped. `platforms.devin` passes `model`, `allowed-tools` and `max-nesting` through.                                                       |
| D7  | MCP translates `${VAR}` to `${env:VAR}` in `command`/`args`/`env`/`url`/`headers` (Cursor precedent). `mcp_config.json` is merged: unmanaged servers are kept and stale managed ones pruned. `mcp_config.local.json` is never touched.                                                    |
| D8  | `permissions.devin: { allow, deny, ask }` merges into `config.json`. ULIS owns the `permissions` key **only when the block is set**; every other key, and the whole file when the block is unset, is preserved. Hooks are not emitted. `raw/devin/config.json` covers `read_config_from`. |
| D9  | One PR per phase, stacked. Each passes format, lint, test, build, the Node smoke run, `gen:screenshot` and `format:check`.                                                                                                                                                                |
| D10 | Verification per phase: a docs pass plus a sandboxed Devin CLI pass (see [Verification protocol](#verification-protocol)). Anything needing an authenticated session goes under "Not verified".                                                                                           |

## Native layout (verified against docs, 2026-11-20)

| ULIS        | Project                      | Global (Linux/macOS; Windows `AppData/Roaming/devin`) | Source                                                                                                                                                |
| ----------- | ---------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| skills      | `.devin/skills/<n>/SKILL.md` | `~/.config/devin/skills/`                             | [skills overview](https://docs.devin.ai/cli/extensibility/skills/overview)                                                                            |
| rules       | `.devin/rules/*.md`          | `~/.devin/rules/*.md` (not under `.config`)           | [rules](https://docs.devin.ai/cli/extensibility/rules), [customizations](https://docs.devin.ai/desktop/devin-local/customizations)                    |
| agents      | `.devin/agents/<n>.md`       | `~/.config/devin/agents/`                             | [subagents](https://docs.devin.ai/cli/subagents)                                                                                                      |
| MCP         | `.devin/mcp_config.json`     | `~/.config/devin/mcp_config.json`                     | [MCP config](https://docs.devin.ai/cli/extensibility/mcp/configuration), [config file](https://docs.devin.ai/cli/reference/configuration/config-file) |
| permissions | `.devin/config.json`         | `~/.config/devin/config.json`                         | [permissions](https://docs.devin.ai/cli/reference/permissions)                                                                                        |

`XDG_CONFIG_HOME` is ignored, matching the hardcoded `.config/opencode` path the OpenCode target uses. Devin documents XDG support only on its air-gapped and Cascade pages.

## Phase 1: registry, skills, MCP, install

Branch `feat/devin-skills-mcp`. Delivers a usable target on its own.

- `src/platforms.ts`: `PLATFORMS`, labels, descriptions, `PLATFORM_DIRS.devin = { home: { default: ".config/devin", win32: "AppData/Roaming/devin" }, project: ".devin" }`.
- `src/generators/platforms/devin/`: `index.ts`, `skills.ts` (copy `buildAntigravitySkillDirs`), `mcp.ts`.
  - MCP emits `{ mcpServers }`. A local server becomes `command`/`args`/`env`; a remote one becomes `url` + `transport` (`http`|`sse`) + `headers`. `enabled: false` / `disabled: true` becomes `disabled: true`. `localFallback` and `cwd` are dropped.
- `src/generators/index.ts`: add to `GENERATORS`.
- `src/utils/env-var.ts`: `${VAR}` → `${env:VAR}` for devin.
- `src/utils/skill-frontmatter.ts`: check whether any canonical key needs `stripKeys`. Devin accepts `model`, so probably none.
- `src/install/platforms.ts` `installDevin` and `src/install.ts` switch, with the root-entry prune options copied from `installAntigravity`.
- `src/utils/preserved-native-configs.data.ts`: a `mcp_config.json` entry (`overlay: "json"`, `mcpKey: "mcpServers"`).
- `PLATFORM_INSTALL_SKIP_NAMES`: add `mcp_config.json` and `config.json`, so `config.json` is never a root entry even before phase 4.
- `src/install/preview.ts`: show devin MCP commands and URLs in the trust preview.
- `src/install/post-install.ts`: `SKILL_PLATFORM_AGENT_NAMES.devin = "devin"`. Test both the `"*"` section and an explicit section.
- Schema and parser unions: audit `src/schema/{skill,mcp,extensions,permissions}.ts` and `src/parsers/{skill,rule}.ts` for explicit platform keys.
- Tests:
  - `src/generators/platforms/devin/index.test.ts`
  - a devin block in `tests/golden-artifacts.ts` (hand-edited) and `tests/integration.test.ts`
  - `src/install.runinstall-devin.test.ts`, temp dirs only, covering:
    - unmanaged skills and MCP servers survive
    - stale managed ones are pruned
    - `--no-prune`
    - a failed copy deletes nothing that wasn't blocking it
    - both scopes
    - an existing `config.json` is untouched
    - `mcp_config.local.json` is untouched
  - every shared test that iterates `PLATFORMS`
- Docs and examples:
  - `docs/SPEC.md` capability matrix and adapter section
  - `docs/CLI.md`, `docs/index.md`, `docs/guide/*`
  - `README.md`
  - `AGENTS.md`: platform list, blast radius (`~/.config/devin/`, `./.devin/`), preserved list, the "other N adapters" count, doc link
  - `skills/ulis/`, `CHANGELOG.md`, `package.json` description
  - `src/scaffold/` template and its inlined twin
  - `src/tools/dev-install.ts`
  - `example/raw/devin/`
  - `tui.svg`
- Document the duplicate-skill caveat: Devin also imports `.claude/skills`, `.codex/skills` and `.agents/skills`, plus the `read_config_from` off-switch. The off-switch only works through a raw fragment once phase 4 lands.

## Phase 2: rules

Branch `feat/devin-rules`, stacked on phase 1.

- `devin/rules.ts`: reuse `buildAntigravityRuleArtifact`'s mapping. If the logic is identical, extract it to `src/generators/shared/` and leave both targets as callers.
- Build validator: carry over the Antigravity name-collision check only. No size warning.
- Global install: a second pass writes generated `rules/` to `~/.devin/rules/`, following `installForgecode`'s two-pass pattern:
  - the root-entry sweep is deferred until both passes succeed
  - the second pass does not inherit the first pass's `namedDirectories`
  - the manifest records the second destination
- Project install: rules stay in `.devin/rules/` (single pass).
- Tests, temp dirs only:
  - nothing in `~/.devin/` outside `rules/` is read or written
  - unmanaged rules there survive
  - a failure in pass 2 leaves pass 1's prune unrun
  - `--no-prune`
- Docs: SPEC matrix row "Rule instruction discovery: native", the adapter section, `AGENTS.md` blast radius (`~/.devin/rules/`).

## Phase 3: subagents

Branch `feat/devin-agents`, stacked on phase 2.

- `src/utils/tool-mapper.ts`: add `devin` to `ToolPlatform` and `PLATFORM_TOOL_NAMES`:

  | canonical | Devin                 |
  | --------- | --------------------- |
  | `read`    | `read`                |
  | `write`   | `write`               |
  | `edit`    | `edit`, `apply_patch` |
  | `bash`    | `exec`                |
  | `search`  | `grep`, `glob`        |
  | `browser` | `webfetch`            |
  | `agent`   | `run_subagent`        |

  Names come from the [lifecycle hooks](https://docs.devin.ai/cli/extensibility/hooks/lifecycle-hooks) tool list.

- `devin/agents.ts` emits `name`, `description`, `allowed-tools`, and `platforms.devin` passthrough (`model`, `allowed-tools`, `max-nesting`, anything else).
  - All tools true: omit the field (omitted means all tools).
  - All-false or unmappable string allowlist: omit the field and list the canonical tools in a `[ULIS tools]` comment.
- `src/validators/devin.ts`: warn for an all-false or unmappable list (it grants all tools), unless `platforms.devin.allowed-tools` is set.
- Schema: a `platforms.devin` agent block in `src/schema/agent*.ts`, then `bun run gen:reference` and `gen:schemas`.
- Tests: the mapping table, the warning, the passthrough, golden artifacts.
- Docs: SPEC adapter section notes that subagents are "experimental" upstream.

## Phase 4: permissions and `config.json`

Branch `feat/devin-permissions`, stacked on phase 3.

- `src/schema/permissions.ts`: `devin: { allow?, deny?, ask? }` as string arrays (`Exec(git)`, `Read(src/**)`, `Fetch(domain:x)`, `mcp__s__*`).
- The generator emits `config.json` only when `permissions.devin` or `raw/devin/config.json` exists.
- Preserved-native-config entry for `config.json`, as a JSON overlay that preserves every key except `permissions`, and preserves that too when the generated file has none.
  - Global scope: only `permissions`, `read_config_from` and `hooks` are valid in project `config.json`. The user file also holds `agent.model` and similar keys, which are preserved.
- Trust preview: show devin `allow` rules.
- Tests, temp dirs only:
  - unset block: an existing `config.json` (with Devin-written approvals) is byte-identical after install
  - set block: `permissions` is replaced and other keys are kept
  - a raw `read_config_from` fragment merges in
- Docs:
  - SPEC "Fine-grained tool permissions: ✓"
  - the caveat that saved "Allow for project" approvals are overwritten when `permissions.devin` is set
  - the duplicate-import off-switch example
  - hooks not emitted (Devin reads `.claude/settings*.json` hooks itself)
  - reverse-states row if a toggle is added (none planned)

## Verification protocol

For every phase:

1. **Docs pass.** `bun run dev`, then compare every file under `example/generated/devin/` with the cited pages: keys, enums, separators, paths. Re-fetch the pages; don't work from notes.
2. **CLI pass.** Use a sandbox under the session scratchpad:
   - Read `https://cli.devin.ai/install.sh` before running it, then install with `HOME` and `XDG_CONFIG_HOME` pointing at the scratch dir. No `devin auth login`.
   - Run `bun run dev:install` into a temp project and the scratch home, then:
     - `devin skills paths|list|show`: discovery in both scopes, frontmatter parsing, and duplicate names between `.devin/skills` and `.claude/skills`.
     - `devin rules paths|list|show` (phase 2): `trigger`, and how a multi-glob `"a, b"` parses.
     - `devin mcp list|get` with a stub stdio server that writes its argv and env to a file. This proves `${env:VAR}` expansion only if `mcp list` starts servers; otherwise record it as not verified.
   - Report which commands needed auth.
3. **Not verified** (PR body): what `allowed-tools: []` means at runtime, permission-rule matching, any CLI command that required auth, and whether Desktop's MCP UI rewrites `mcp_config.json`.

## Out of scope

- Cloud Devin output.
- Windsurf/Cascade workflows, memories and `~/.codeium/`.
- Commands-as-skills conversion.
- Hooks.
- Devin plugins (`.devin-plugin/plugin.json`).
- `AGENTS.md` / `~/.config/devin/AGENTS.md` generation.
- XDG support.

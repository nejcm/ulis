# ulis

TypeScript CLI that generates AI tool configs. Dev runtime: Bun.
Checks: `bun run format && bun run lint && bun run test`.

- [`CONTEXT.md`](CONTEXT.md) — glossary; use its terms when describing changes.
- [`.agents/add-platform/`](.agents/add-platform/SKILL.md) — read before adding or changing a platform target.
- [`docs/SPEC.md`](docs/SPEC.md) architecture, [`docs/CLI.md`](docs/CLI.md) CLI surface, [`docs/TESTING.md`](docs/TESTING.md) test guidance.

## Install deletes user files

- Never run `ulis install` or `ulis preset` against a real destination — `--global` prunes the user's real `~/.claude/`, `~/.codex/`, etc. `bun run dev` builds into `example/generated/`; `bun run dev:install` installs into a temp dir; tests pass an explicit temp home/dest.
- `prune` is on and `backup` off by default. A change to prune or manifest reconciliation needs a test proving unmanaged entries survive.
- There is no uninstall: removal is prune against the ownership manifest, so never add a write path that skips the manifest.

## Rules

- **No bundled canonical content.** The CLI parses, validates and generates; user-facing content comes from `ulis init` or the user's tree. `example/` is a reference, not shipped content.
- **Same source in, byte-identical generated files out.** No timestamps, randomness or traversal-order dependence, direct or through a helper.
- **Preserve what we did not write.** Unmanaged destination entries survive an install unless a generated entry has the same name. Native config ULIS merges rather than owns is registered in `PRESERVED_NATIVE_CONFIGS` (`src/utils/preserved-native-configs.data.ts`).
- **Every toggle needs its off-switch documented in `docs/CLI.md` in the same change.**

## When you change

- Install code: exercise it with `bun run dev:install` (temp copy of `example/`).
- Generators, parsers, schemas or CLI wiring: `bun run build && node dist/cli.js build --source example` to smoke the Node bundle.
- Zod schemas: `bun run gen:reference` (CI fails on a stale `docs/REFERENCE.md`).
- Generated output on purpose: edit `tests/golden-artifacts.ts` by hand; there is no snapshot regeneration.

# ulis

CLI that compiles a `.ulis/` source tree into native configs for every platform in `src/platforms.ts`. Glossary: [`CONTEXT.md`](CONTEXT.md) — use its terms. Architecture: [`docs/SPEC.md`](docs/SPEC.md). Mechanical repo rules live in `tests/repo-invariants.test.ts`, not here.

## Install deletes user files

- Never run `ulis install` or `ulis preset` against a real destination — `--global` prunes the user's real `~/.claude/`, `~/.codex/`, etc. `bun run dev` builds into `example/generated/`; `bun run dev:install` installs into a temp dir; tests pass an explicit temp home/dest.
- `prune` is on and `backup` off by default. A change to prune or manifest reconciliation needs a test proving unmanaged entries survive.
- There is no uninstall: removal is prune against the ownership manifest, so never add a write path that skips the manifest.

## Judgment calls

- No bundled canonical content: the CLI parses, validates, generates. `example/` is a reference config, not shipped content.
- A change to one adapter is a decision for all of them. Asymmetry is fine when deliberate; shared behavior goes in `src/generators/shared/` first.
- `tests/golden-artifacts.ts` is hand-edited, not snapshots. When output changes on purpose, edit it and say so.
- New runtime dependencies need a stated reason.

## Checks

`bun run format && bun run lint && bun run test`. After touching generators, parsers, schemas or CLI wiring, also `bun run build && node dist/cli.js build --source example`; after a schema change, `bun run gen:reference`.

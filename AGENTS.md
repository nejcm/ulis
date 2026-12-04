# ulis

TypeScript CLI that generates AI tool configs. Dev runtime: Bun.
Checks: `bun run format && bun run lint && bun run test`.

## Install deletes user files

- Never run `ulis install` or `ulis preset` against a real destination — `--global` prunes the user's real `~/.claude/`, `~/.codex/`, etc. `bun run dev` builds into `example/generated/`; `bun run dev:install` installs into a temp dir; tests pass an explicit temp home/dest.
- `prune` is on and `backup` off by default. A change to prune or manifest reconciliation needs a test proving unmanaged entries survive.
- There is no uninstall: removal is prune against the ownership manifest, so never add a write path that skips the manifest.

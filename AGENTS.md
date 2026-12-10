# ulis

TypeScript CLI that generates AI tool configs. Dev runtime: Bun.
Checks: `bun run format && bun run lint && bun run test`.
After changing CLI flags or commands, run `bun run gen:reference`; CI fails on a stale `docs/REFERENCE.md`.
Never run `ulis install`/`ulis preset` against a real HOME or repo — prune deletes; use `bun run dev:install` or a temp dir.

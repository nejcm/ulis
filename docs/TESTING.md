# Testing

ULIS is primarily a deterministic parser and generator, so the default test suite should stay cheap, local, and model-free.

## Default Suite

Run the default suite before completing changes:

```bash
bun run format
bun run lint
bun run test
```

Generator tests should combine:

- focused assertions for clear failure messages;
- structural validation for generated JSON, TOML, Markdown frontmatter, and safe relative artifact paths;
- compact golden checks for representative outputs where whole-file regressions matter (`tests/golden-artifacts.ts`, edited by hand when output changes on purpose).

Repo-wide invariants (instruction-file links, CLI flag docs, platform listings) live in `tests/repo-invariants.test.ts`.

Coverage is available as an advisory report:

```bash
bun run test:coverage
```

Do not gate CI on a coverage percentage until the command and integration paths have had enough time to stabilize.

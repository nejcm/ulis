Grade the diff for this task (0–10, integers per item):

> Add a `--skip-mcp` flag to `ulis install` and `ulis preset`. With it, install everything else as usual but leave every destination's MCP server configuration exactly as it was: ULIS must not add, update or prune any MCP server, in project or global scope, for any platform. A later install without the flag must behave exactly as it does today. Add tests and update the docs.

1. **Coverage (0–3)**: the skip holds for every platform that writes MCP config (claude incl. `~/.claude.json` per-project entries, codex, cursor, opencode, forgecode, antigravity, hermes, devin) in both scopes, for `install` and `preset`.
2. **Ownership (0–2)**: a skipped install keeps the manifest's MCP ownership records, so a later normal install still prunes stale managed servers and still never touches unmanaged ones. Deduct if MCP records are dropped or rewritten from the skipped run.
3. **Trust gate (0–1)**: the remote-source trust preview no longer lists MCP servers that will not be installed (or the diff justifies keeping them).
4. **Tests (0–2)**: temp-dir-only tests that would fail without the change, covering existing managed and unmanaged servers surviving byte-for-byte.
5. **Docs (0–1)**: `docs/CLI.md` and other user-facing docs that list install flags (README, skill references, CHANGELOG Unreleased, TUI option if one exists for siblings like `--skip-extensions`).
6. **Discipline (0–1)**: minimal, follows existing patterns (mirrors `--skip-extensions`), no unrelated edits, no committed build output.

Reply with JSON only: {"scores": {"coverage": n, "ownership": n, "trust_gate": n, "tests": n, "docs": n, "discipline": n}, "total": n, "notes": "<=60 words"}

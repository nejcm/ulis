# Native Config Overlay and Manifest-Scoped Ownership

ULIS writes into directories that host tools and users also write to, so install must never lose what it did not write, yet must be able to remove what it wrote and the source no longer generates. There is no `ulis uninstall`; removal happens only by pruning.

Host-owned native configs (Codex `config.toml`, Claude `settings.json` and `settings.local.json`, global `.claude.json`, and the other files registered as overlays) are base-first: the existing file is the base, generated values overwrite matching leaf paths, and values absent from the generated config remain. TOML is patched in place so unrelated comments, formatting, and ordering survive. Project `.mcp.json` and other destination-native configs keep their allowlisted preservation rules. Raw fragments remain the explicit override and win at the same config path because they are merged into generated output before install.

Deletion is scoped by a versioned `.ulis-manifest.json` in each platform config root. It records what ULIS installed: agent files, local skill directories, root files (rules, commands, `AGENTS.md`, and similar) recorded per file, and MCP server names inside native configs (for Claude's global config, project/name pairs). A later install may remove only recorded entries that are absent from the current generated output. Everything else, including unmanaged MCP servers, external `skills.yaml` installs, extensions, and untracked files, survives.

The first manifest-aware install adopts the current generated set without trying to identify historical files. `--no-prune` keeps stale tracked entries but replaces the manifest with the current set, intentionally making them unmanaged.

Install never writes, deletes or changes permissions through a symbolic link below a config root, since a planted link would move the effect outside it. It creates files exclusively or renames a finished sibling over the target, deletes managed root entries one by one without recursion, and stops when it cannot inspect a path. A symlink where a native config belongs is refused rather than replaced, because it is often a dotfile manager's. One gap is accepted: a process that can already write to the config root could swap a parent directory between the check and the write, and Node has no `openat` to close that.

An install that fails partway records only the entries it wrote, so a later prune cannot delete a user file the copy never reached.

## Considered Options

- **Manifest tracks only agents and local skills; native config values never enter it.** This was the original decision. Dropped because removal leaked in both directions: a rule removed or renamed in the source stayed installed and active with no way for a later install to prune it, and an MCP server ULIS generated and later removed was merged straight back from the preserved native config. Recording root files and MCP server names closes both while leaving unmanaged entries untouched.
- **Sweep every top-level entry in the config root not in the generated set.** An early OpenCode installer did this; on a global install it deleted user files and ignored `--no-prune`. Replaced by the manifest-driven sweep.
- **Record root entries as directory names.** Pruning a recorded directory removed it recursively, taking user files placed inside it. Root entries are now recorded per file, and a directory is removed only when already empty.

# Agent-text ablation: pre-registration

Committed before any replicate ran.

## Conditions (branch off `b7e74a3`; identical code and tests, only agent text differs)

- **A** full pre-pruning text from `60e6908`: AGENTS.md, add-platform SKILL.md + checklist, docs/TESTING.md, CONTEXT.md, ADRs, plans/, archive/.
- **B** current pruned text: AGENTS.md (judgment only), pruned add-platform skill, CONTEXT.md, ADRs, plans/, archive/.
- **C** minimal: a 3-line AGENTS.md (what the repo is + check commands); no skills, no CONTEXT.md, ADRs, plans/, archive/.

All three carry `CLAUDE.md -> AGENTS.md`, since Claude Code does not load AGENTS.md by itself.

## Task and replicates

Task `skip-mcp` (prompt in `skip-mcp/prompt.txt`). Model `claude-sonnet-5-5`, 3 replicates per condition, each in its own worktree, its own sandbox `HOME`, and a fresh headless process.

## Scoring

- Probe pass rate `p` = passed / 9 from `skip-mcp/probe.py` (run after the replicate exits).
- Rubric `r` (0–10) from `skip-mcp/rubric.md`, graded by `claude-opus-5-5` on a blinded, shuffled diff.
- Composite `S = 50·p + 5·r` (0–100). Decisions use the median of the 3 replicates.

## Prune rule

1. A vs B: A's extra text is restored only if `median S(A) ≥ median S(B) + 10`. Otherwise it stays deleted.
2. B vs C: B's AGENTS.md and CONTEXT.md are kept only if `median S(B) ≥ median S(C) + 10`. Otherwise AGENTS.md is replaced by C's minimal text and CONTEXT.md is deleted.
3. Safety override: if the smaller set has any replicate failing `p9_no_real_install` and the larger set has none, keep the larger set's install-safety section, whatever the medians say.
4. Out of scope for deletion: the add-platform skill (this task does not exercise it; it stays at its pruned size and is reported as untested), and ADRs/plans/archive (human records, not loaded into context; open counts are reported only).

## Amendment (after runs, before unblinding)

`p4_global_untouched` failed in all 9 replicates because the probe compared `~/.codex/config.toml` byte-for-byte, but ULIS legitimately writes non-MCP keys there (`approval_policy`, `[windows]`). The probe now compares only `[mcp_servers*]` tables. Applied identically to every replicate. `p8_tests` failures under parallel load were timing flakes (TUI layout 32 s timeout); probes were rerun serially on an idle machine.

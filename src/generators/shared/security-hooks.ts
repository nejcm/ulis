export interface DerivedHook {
  readonly matcher: string;
  /** Per-handler permission rule; a PreToolUse `matcher` matches the tool name only. */
  readonly if: string;
  readonly command: string;
}

export function blockedCommandHooks(
  security: { readonly blockedCommands?: readonly string[] } | undefined,
): DerivedHook[] {
  return (security?.blockedCommands ?? []).map((blockedCommand) => ({
    matcher: "Bash",
    if: `Bash(${blockedCommand}*)`,
    // Fixed text: a pattern interpolated here could close the quote. Only exit code 2 blocks the call.
    command: `echo "Blocked by ULIS security policy" >&2; exit 2`,
  }));
}

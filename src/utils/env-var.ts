export function translateEnvVar(
  value: string,
  target:
    | "opencode_env"
    | "opencode_header"
    | "codex"
    | "cursor"
    | "claude"
    | "forgecode"
    | "antigravity"
    | "hermes"
    | "devin",
): string {
  return value.replace(/\$\{(\w+)\}/g, (_match, varName) => {
    switch (target) {
      case "opencode_env":
      case "opencode_header":
        return `{env:${varName}}`;
      case "cursor":
      case "devin":
        return `\${env:${varName}}`;
      case "codex":
      case "claude":
      case "forgecode":
      case "antigravity":
      case "hermes":
        return `\${${varName}}`;
      default:
        return `\${${varName}}`;
    }
  });
}

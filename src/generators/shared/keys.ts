const BARE_KEY = /^[A-Za-z0-9_-]+$/u;
const YAML_RESOLVES_NON_STRING = /^[-+]?(?:[0-9]|\.[0-9])/u;
const YAML_RESERVED_SCALAR = /^(?:true|false|null|~|y|n|yes|no|on|off|\.nan|[-+]?\.inf)$/iu;

export function yamlScalarResolvesNonString(value: string): boolean {
  return YAML_RESOLVES_NON_STRING.test(value) || YAML_RESERVED_SCALAR.test(value);
}

export function toTomlKey(segment: string): string {
  return BARE_KEY.test(segment) && !/^-+$/u.test(segment)
    ? segment
    : JSON.stringify(segment).replaceAll("\u007f", "\\u007f");
}

export function toTomlTableHeader(...segments: readonly string[]): string {
  return `[${segments.map(toTomlKey).join(".")}]`;
}

export function toYamlKey(key: string): string {
  return BARE_KEY.test(key) && !/^-+$/u.test(key) && !yamlScalarResolvesNonString(key)
    ? key
    : escapeYamlChars(JSON.stringify(key));
}

// `JSON.stringify` leaves these literal, and a YAML 1.1 reader treats LS and PS as line breaks.
const YAML_ESCAPED_CHARS = /[\u007f-\u009f\u2028\u2029]/gu;

export function escapeYamlChars(value: string): string {
  return value.replace(
    YAML_ESCAPED_CHARS,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

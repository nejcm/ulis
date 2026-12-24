import { escapeYamlChars, toYamlKey, yamlScalarResolvesNonString } from "./keys.js";

export function toYamlScalar(value: string): string {
  const needsQuotes =
    value.length === 0 ||
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029\ud800-\udfff#{}[\],&*!|>'"%@`\\]/u.test(value) ||
    /^[-?:]/u.test(value) ||
    /:(?:\s|$)/u.test(value) ||
    yamlScalarResolvesNonString(value) ||
    /^\s|\s$/u.test(value);
  return needsQuotes ? quoteYamlString(value) : value;
}

export function quoteYamlString(value: string): string {
  return escapeYamlChars(JSON.stringify(value));
}

export function serializeYamlLines(data: Record<string, unknown>): string[] {
  const lines: string[] = [];
  appendObject(lines, data, 0, new WeakSet([data]));
  return lines;
}

// A line break in the note would end the comment and emit live YAML.
export function toYamlComment(note: string): string {
  return `# ${escapeYamlChars(JSON.stringify(note).slice(1, -1))}`;
}

export function partitionReservedExtras(
  extra: Record<string, unknown>,
  reserved: Iterable<string>,
): { extras: Record<string, unknown>; notes: string[] } {
  const reservedKeys = new Set(reserved);
  const extras: Record<string, unknown> = {};
  const notes: string[] = [];
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined) continue;
    if (reservedKeys.has(key)) {
      notes.push(`ULIS dropped the platform field '${key}' because it collides with a generated field.`);
      continue;
    }
    extras[key] = value;
  }
  return { extras, notes };
}

export function serializeYamlFrontmatter(data: Record<string, unknown>, notes: readonly string[] = []): string {
  return ["---", ...notes.map(toYamlComment), ...serializeYamlLines(data), "---"].join("\n");
}

function appendObject(
  lines: string[],
  data: Record<string, unknown>,
  indent: number,
  ancestors: WeakSet<object>,
): void {
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) continue;
    const prefix = `${" ".repeat(indent)}${toYamlKey(key)}:`;
    appendValue(lines, prefix, value, indent, ancestors);
  }
}

function appendValue(
  lines: string[],
  prefix: string,
  value: unknown,
  indent: number,
  ancestors: WeakSet<object>,
): void {
  if (indent >= 200) throw new Error("Cannot serialize YAML frontmatter deeper than 100 levels");
  if (value === null || typeof value !== "object" || value instanceof Date) {
    lines.push(`${prefix} ${scalar(value)}`);
    return;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== null && prototype !== Object.prototype) {
    throw new Error("Cannot serialize non-plain YAML frontmatter value");
  }
  if (ancestors.has(value)) throw new Error("Cannot serialize cyclic YAML frontmatter");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (value.length === 0) return void lines.push(`${prefix} []`);
      lines.push(prefix);
      for (const item of value) appendArrayItem(lines, item, indent + 2, ancestors);
    } else {
      const entries = Object.entries(value).filter(([, nested]) => nested !== undefined);
      if (entries.length === 0) return void lines.push(`${prefix} {}`);
      lines.push(prefix);
      appendObject(lines, Object.fromEntries(entries), indent + 2, ancestors);
    }
  } finally {
    ancestors.delete(value);
  }
}

function appendArrayItem(lines: string[], value: unknown, indent: number, ancestors: WeakSet<object>): void {
  const prefix = `${" ".repeat(indent)}-`;
  if (value === undefined) return void lines.push(`${prefix} null`);
  const start = lines.length;
  appendValue(lines, prefix, value, indent, ancestors);
  if (lines[start] === prefix && lines.length > start + 1) {
    lines.splice(start, 2, `${prefix} ${lines[start + 1]!.slice(indent + 2)}`);
  }
}

function scalar(value: unknown): string {
  if (typeof value === "string") return toYamlScalar(value);
  if (value instanceof Date) return toYamlScalar(value.toISOString());
  if (value === null) return "null";
  if (typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (Number.isNaN(value)) return ".nan";
    if (value === Number.POSITIVE_INFINITY) return ".inf";
    if (value === Number.NEGATIVE_INFINITY) return "-.inf";
    return String(value);
  }
  throw new Error(`Cannot serialize ${typeof value} YAML frontmatter value`);
}

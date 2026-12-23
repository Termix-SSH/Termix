/**
 * Name and value pairs a user adds to a host (rack, owner, ticket link).
 * Stored on the host as JSON. Not secret.
 */
export interface CustomField {
  name: string;
  value: string;
}

export const MAX_CUSTOM_FIELDS = 30;
export const MAX_FIELD_NAME = 64;
export const MAX_FIELD_VALUE = 1024;

// Control characters would be read as keys when a snippet is typed into a
// terminal, so neither part may hold one.
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const BRACES = /[{}]/;

export type CustomFieldProblem =
  "list" | "count" | "name" | "duplicate" | "value";

function readPair(input: unknown): CustomField | CustomFieldProblem {
  if (!input || typeof input !== "object") return "list";
  const { name, value } = input as { name?: unknown; value?: unknown };
  if (typeof name !== "string") return "name";
  const key = name.trim();
  if (
    !key ||
    key.length > MAX_FIELD_NAME ||
    CONTROL.test(key) ||
    BRACES.test(key)
  ) {
    return "name";
  }
  if (typeof value !== "string") return "value";
  const text = value.trim();
  if (text.length > MAX_FIELD_VALUE || CONTROL.test(text)) return "value";
  return { name: key, value: text };
}

/** Strict check for a write: the clean list, or what is wrong with it. */
export function checkCustomFields(
  input: unknown,
): { fields: CustomField[] } | { problem: CustomFieldProblem } {
  if (input === null) return { fields: [] };
  if (!Array.isArray(input)) return { problem: "list" };
  if (input.length > MAX_CUSTOM_FIELDS) return { problem: "count" };
  const fields: CustomField[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const pair = readPair(item);
    if (typeof pair === "string") return { problem: pair };
    const key = pair.name.toLowerCase();
    if (seen.has(key)) return { problem: "duplicate" };
    seen.add(key);
    fields.push(pair);
  }
  return { fields };
}

/**
 * The fields of a stored or received value. Anything that breaks the rules is
 * dropped, so data from a sync, a source or a file can never go past them.
 */
export function parseCustomFields(input: unknown): CustomField[] {
  let list = input;
  if (typeof input === "string") {
    try {
      list = JSON.parse(input);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const fields: CustomField[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const pair = readPair(item);
    if (typeof pair === "string") continue;
    const key = pair.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    fields.push(pair);
    if (fields.length === MAX_CUSTOM_FIELDS) break;
  }
  return fields;
}

/** The column value: JSON text, or null when there are no fields. */
export function storedCustomFields(input: unknown): string | null {
  const fields = parseCustomFields(input);
  return fields.length > 0 ? JSON.stringify(fields) : null;
}

export function customFieldValue(
  input: unknown,
  name: string,
): string | undefined {
  const wanted = name.trim().toLowerCase();
  return parseCustomFields(input).find(
    (field) => field.name.toLowerCase() === wanted,
  )?.value;
}

/** The address of a value that is a web link. Only http and https. */
export function customFieldLink(value: string): string | null {
  if (!/^https?:\/\//i.test(value) || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

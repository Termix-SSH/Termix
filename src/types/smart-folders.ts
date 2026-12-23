/**
 * A smart folder is a saved host filter. The rules are stored on the server
 * and matched in the app, against the hosts it already has.
 */

export const SMART_VALUE_FIELDS = [
  "tag",
  "os",
  "status",
  "protocol",
  "auth",
  "feature",
  "text",
] as const;

export type SmartValueField = (typeof SMART_VALUE_FIELDS)[number];

export type SmartRule =
  /** Matches when any one of the values does. */
  | { field: SmartValueField; values: string[] }
  /** No values means the host has the field at all. */
  | { field: "customField"; name: string; values: string[] }
  /** Opened in the last `days`, or with `older` not opened in that long. */
  | { field: "lastUsed"; days: number; older: boolean };

export type SmartRuleField = SmartRule["field"];

export interface SmartFolderRules {
  match: "all" | "any";
  rules: SmartRule[];
}

export interface SmartFolder {
  id: number;
  syncId: string;
  name: string;
  rules: SmartFolderRules;
}

export const MAX_SMART_FOLDERS = 50;
export const MAX_SMART_FOLDER_NAME = 64;
export const MAX_SMART_RULES = 20;
export const MAX_SMART_VALUES = 50;
export const MAX_SMART_VALUE = 128;
export const MAX_SMART_DAYS = 3650;

function readValues(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > MAX_SMART_VALUES) return null;
  const values: string[] = [];
  for (const item of input) {
    if (typeof item !== "string") return null;
    const value = item.trim();
    if (value.length > MAX_SMART_VALUE) return null;
    if (value && !values.includes(value)) values.push(value);
  }
  return values;
}

function readRule(input: unknown): SmartRule | null {
  if (!input || typeof input !== "object") return null;
  const rule = input as Record<string, unknown>;
  if (rule.field === "lastUsed") {
    const days = Number(rule.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_SMART_DAYS) {
      return null;
    }
    return { field: "lastUsed", days, older: rule.older === true };
  }
  const values = readValues(rule.values);
  if (!values) return null;
  if (rule.field === "customField") {
    const name = typeof rule.name === "string" ? rule.name.trim() : "";
    if (!name || name.length > MAX_SMART_VALUE) return null;
    return { field: "customField", name, values };
  }
  const field = SMART_VALUE_FIELDS.find((entry) => entry === rule.field);
  if (!field || values.length === 0) return null;
  return { field, values };
}

/** Strict check for a write; null when anything in it is wrong. */
export function checkSmartRules(input: unknown): SmartFolderRules | null {
  if (!input || typeof input !== "object") return null;
  const { match, rules } = input as { match?: unknown; rules?: unknown };
  if (match !== "all" && match !== "any") return null;
  if (!Array.isArray(rules) || rules.length === 0) return null;
  if (rules.length > MAX_SMART_RULES) return null;
  const read = rules.map(readRule);
  return read.every((rule): rule is SmartRule => rule !== null)
    ? { match, rules: read }
    : null;
}

/**
 * The rules of a stored or synced value. A rule this version cannot read is
 * dropped. With none left the folder is empty, never "every host".
 */
export function parseSmartRules(input: unknown): SmartFolderRules {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      value = null;
    }
  }
  const { match, rules } = (value ?? {}) as {
    match?: unknown;
    rules?: unknown;
  };
  return {
    match: match === "any" ? "any" : "all",
    rules: Array.isArray(rules)
      ? rules
          .slice(0, MAX_SMART_RULES)
          .map(readRule)
          .filter((rule): rule is SmartRule => rule !== null)
      : [],
  };
}

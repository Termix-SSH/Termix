import type { PluginSettingsField } from "@/api/plugins-api";
import { listEntries } from "@/settings/settings-fields-util";

/**
 * List edits for app.requestSettingsChange: add or remove single items of a
 * list setting, so a plugin that cannot read the value now (another
 * plugin's settings) need not send the whole list.
 */

export interface ListEdit {
  add?: unknown[];
  remove?: unknown[];
}

/** Field types whose value can be a list, and so take an edit. */
const LIST_TYPES = new Set(["list", "multiselect", "json"]);

export function takesListEdit(field: PluginSettingsField): boolean {
  return LIST_TYPES.has(field.type);
}

/**
 * A field's value as a list, or null when it is not one. Not set is an
 * empty list. A string in a `list` field was saved while it was a textarea:
 * one item per non-blank line, as the settings screen shows it.
 */
export function asList(
  field: PluginSettingsField,
  value: unknown,
): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];
  if (field.type === "list" && typeof value === "string") {
    return listEntries(value);
  }
  return null;
}

/** An item as JSON with its object keys sorted, to compare items. */
export function itemKey(item: unknown): string {
  return JSON.stringify(sortKeys(item)) ?? "undefined";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}

/**
 * The list after an edit: every item equal to one in `remove` goes, then
 * each item of `add` that is not there yet comes last, in order, once.
 */
export function editList(list: unknown[], edit: ListEdit): unknown[] {
  const removed = new Set((edit.remove ?? []).map(itemKey));
  const next = list.filter((item) => !removed.has(itemKey(item)));
  const there = new Set(next.map(itemKey));
  for (const item of edit.add ?? []) {
    const key = itemKey(item);
    if (there.has(key)) continue;
    there.add(key);
    next.push(item);
  }
  return next;
}

/**
 * The new value of each edited key, from the values now. A key whose field
 * takes no edit, or whose value now is not a list, gets an error instead.
 */
export function applyListEdits(
  fields: PluginSettingsField[],
  now: Record<string, unknown>,
  edits: Record<string, ListEdit>,
): { values: Record<string, unknown> } | { errors: Record<string, string> } {
  const values: [string, unknown][] = [];
  const errors: [string, string][] = [];
  for (const [key, edit] of Object.entries(edits)) {
    const field = fields.find((entry) => entry.key === key);
    if (!field || !takesListEdit(field)) {
      errors.push([key, "Not a list setting"]);
      continue;
    }
    const list = asList(field, Object.hasOwn(now, key) ? now[key] : undefined);
    if (!list) errors.push([key, "Not a list now"]);
    else values.push([key, editList(list, edit)]);
  }
  return errors.length > 0
    ? { errors: Object.fromEntries(errors) }
    : { values: Object.fromEntries(values) };
}

export interface ListDiff {
  added: unknown[];
  removed: unknown[];
  /** Items of the new list that were there before. */
  kept: number;
}

/** What changes between two lists, items compared as JSON. */
export function diffLists(now: unknown[], next: unknown[]): ListDiff {
  const before = new Set(now.map(itemKey));
  const after = new Set(next.map(itemKey));
  let kept = 0;
  const added: unknown[] = [];
  for (const item of next) {
    if (before.has(itemKey(item))) kept++;
    else added.push(item);
  }
  const removed = now.filter((item) => !after.has(itemKey(item)));
  return { added, removed, kept };
}

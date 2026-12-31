/**
 * List edits for app.requestSettingsChange: add or remove single items of a
 * list setting, so a plugin that cannot read the value now (another plugin's
 * settings) need not send the whole list. The prompt previews them and the
 * server makes them on the value it has when it saves.
 */

export interface ListEdit {
  add?: unknown[];
  remove?: unknown[];
}

/** Field types whose value can be a list, and so take an edit. */
const LIST_TYPES = new Set(["list", "multiselect", "json"]);

export function takesListEdit(field: { type: string }): boolean {
  return LIST_TYPES.has(field.type);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/** Why an edit is not one, or null. */
export function editProblem(edit: unknown): string | null {
  if (!isObject(edit)) return "An edit must be { add, remove }";
  const { add = [], remove = [] } = edit;
  if (!Array.isArray(add)) return "add must be a list";
  if (!Array.isArray(remove)) return "remove must be a list";
  if (add.length === 0 && remove.length === 0) {
    return "An edit needs items to add or remove";
  }
  return null;
}

/** A `list` field stores trimmed lines and drops the blank ones. */
function asStored(type: string, items: unknown[]): unknown[] {
  if (type !== "list") return items;
  return items
    .map((item) => (typeof item === "string" ? item.trim() : item))
    .filter((item) => item !== "");
}

/**
 * A field's value as a list, or null when it is not one. Not set is an
 * empty list. A string in a `list` field was saved while it was a textarea:
 * one item per non-blank line, as the settings screen shows it.
 */
export function asList(
  field: { type: string },
  value: unknown,
): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];
  if (field.type === "list" && typeof value === "string") {
    return asStored("list", value.split(/\r?\n/));
  }
  return null;
}

/** An item as JSON with its object keys sorted, to compare items. */
export function itemKey(item: unknown): string {
  return JSON.stringify(sortKeys(item)) ?? "undefined";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

/**
 * The list after an edit: every item equal to one in `remove` goes, then
 * each item of `add` that is not there yet comes last, in order, once. An
 * item in both stays where it is.
 */
export function editList(list: unknown[], edit: ListEdit): unknown[] {
  const added = edit.add ?? [];
  const kept = new Set(added.map(itemKey));
  const removed = new Set(
    (edit.remove ?? []).map(itemKey).filter((key) => !kept.has(key)),
  );
  const next = list.filter((item) => !removed.has(itemKey(item)));
  const there = new Set(next.map(itemKey));
  for (const item of added) {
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
  fields: { key: string; type: string }[],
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
    if (!list) {
      errors.push([key, "Not a list now"]);
      continue;
    }
    values.push([
      key,
      editList(list, {
        add: asStored(field.type, edit.add ?? []),
        remove: asStored(field.type, edit.remove ?? []),
      }),
    ]);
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

/**
 * What changes between two lists, items compared as JSON and counted, so a
 * duplicate that goes or comes shows too.
 */
export function diffLists(now: unknown[], next: unknown[]): ListDiff {
  const left = new Map<string, number>();
  for (const item of now) {
    const key = itemKey(item);
    left.set(key, (left.get(key) ?? 0) + 1);
  }
  let kept = 0;
  const added: unknown[] = [];
  for (const item of next) {
    const key = itemKey(item);
    const count = left.get(key) ?? 0;
    if (count === 0) added.push(item);
    else {
      left.set(key, count - 1);
      kept++;
    }
  }
  const removed = now.filter((item) => {
    const key = itemKey(item);
    const count = left.get(key) ?? 0;
    if (count > 0) left.set(key, count - 1);
    return count > 0;
  });
  return { added, removed, kept };
}

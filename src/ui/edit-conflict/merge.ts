import { defaultValuesEqual } from "@/types/host-defaults";

/**
 * How a form's value splits into parts: a field, or fields that only make
 * sense together, like a login.
 */
export interface EditShape<T> {
  parts: (...values: T[]) => string[];
  read: (value: T, part: string) => unknown;
  /** `into` with one part from `from`. */
  take: (into: T, from: T, part: string) => T;
  /** The part of a stored field the form may not show, like a password. */
  hiddenPart: (field: string) => string | null;
}

export interface Merged<T> {
  /** Yours, with every part only the other person changed. */
  value: T;
  taken: string[];
  /** Parts both people changed. The value still has yours. */
  conflicts: string[];
}

/** Puts two edits of the same thing together. `changed` names stored fields. */
export function mergeEdits<T>(
  shape: EditShape<T>,
  base: T,
  mine: T,
  theirs: T,
  changed: string[] = [],
): Merged<T> {
  const hidden = new Set(changed.map(shape.hiddenPart));
  const same = (a: T, b: T, part: string) =>
    defaultValuesEqual(shape.read(a, part), shape.read(b, part));
  const merged: Merged<T> = { value: mine, taken: [], conflicts: [] };
  for (const part of shape.parts(base, mine, theirs)) {
    if (same(base, theirs, part) && !hidden.has(part)) continue;
    if (same(base, mine, part)) {
      merged.value = shape.take(merged.value, theirs, part);
      merged.taken.push(part);
    } else if (!same(mine, theirs, part) || hidden.has(part)) {
      merged.conflicts.push(part);
    }
  }
  return merged;
}

/** A shape for a flat form: every key is a part of its own. */
export function flatShape<T extends object>(
  keys: (keyof T & string)[],
): EditShape<T> {
  return {
    parts: () => keys,
    read: (value, part) => value[part as keyof T],
    take: (into, from, part) => ({
      ...into,
      [part]: from[part as keyof T],
    }),
    hiddenPart: () => null,
  };
}

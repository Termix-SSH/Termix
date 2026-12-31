import { mergeEdits, type EditShape } from "./merge";

/** Both people changed these parts. */
export interface Conflict<T> {
  parts: string[];
  mine: T;
  theirs: T;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Asks which parts to take from the other person. Null when cancelled. */
export type AskConflict<T> = (
  conflict: Conflict<T>,
) => Promise<string[] | null>;

/** What a refused save says, or null for any other error. */
export function editConflictOf(
  error: unknown,
): { changed: string[]; current: Record<string, unknown> } | null {
  const data = (error as { response?: { data?: unknown } } | null)?.response
    ?.data;
  if (!isRecord(data) || data.code !== "EDIT_CONFLICT") return null;
  if (!isRecord(data.current)) return null;
  return {
    changed: Array.isArray(data.changed) ? data.changed.map(String) : [],
    current: data.current,
  };
}

/** Merges by itself this often before giving up on a very busy record. */
const MAX_TRIES = 8;

/**
 * Saves an edit made from an older copy without losing anyone's change.
 * Parts only one person changed are merged, for parts both changed it asks.
 * Null when that question was cancelled: nothing is saved then.
 */
export async function saveMerged<T, R>({
  shape,
  base,
  mine,
  version,
  send,
  read,
  ask,
}: {
  shape: EditShape<T>;
  /** What the form was loaded with. */
  base: T;
  mine: T;
  version: unknown;
  send: (value: T, version: unknown) => Promise<R>;
  /** The form value and version of the record the server answered with. */
  read: (current: Record<string, unknown>) => { value: T; version: unknown };
  ask: AskConflict<T>;
}): Promise<{ saved: R; value: T; taken: string[] } | null> {
  const taken = new Set<string>();
  let value = mine;
  for (let tries = 1; ; tries++) {
    try {
      return {
        saved: await send(value, version),
        value,
        taken: [...taken],
      };
    } catch (error) {
      const conflict = editConflictOf(error);
      if (!conflict || tries === MAX_TRIES) throw error;
      const theirs = read(conflict.current);
      const merged = mergeEdits(
        shape,
        base,
        value,
        theirs.value,
        conflict.changed,
      );
      for (const part of merged.taken) taken.add(part);
      value = merged.value;
      if (merged.conflicts.length > 0) {
        const picked = await ask({
          parts: merged.conflicts,
          mine: value,
          theirs: theirs.value,
        });
        if (!picked) return null;
        for (const part of picked)
          value = shape.take(value, theirs.value, part);
      }
      base = theirs.value;
      version = theirs.version;
    }
  }
}

/**
 * Fields a synced row got after 26.10.0. A server or a desktop from before one
 * sends the row without it, and has it empty right after its own update.
 */

import { getTableColumns, getTableName, is, Table } from "drizzle-orm";
import { NEW_COLUMNS } from "../database/db/new-columns.js";
import type { SyncRow } from "../plugins/sdk/backend.js";
import type { RegisteredSyncEntity } from "../plugins/sync-registry.js";

const known = new WeakMap<object, Set<string>>();

export function newFields(entity: RegisteredSyncEntity): Set<string> {
  if (!is(entity.table, Table)) return new Set();
  const table = entity.table;
  let fields = known.get(table);
  if (!fields) {
    const added = new Set(
      NEW_COLUMNS.filter(([name]) => name === getTableName(table)).map(
        ([, column]) => column,
      ),
    );
    fields = new Set(
      Object.entries(getTableColumns(table))
        .filter(([, column]) => added.has(column.name))
        .map(([field]) => field),
    );
    known.set(table, fields);
  }
  return fields;
}

/** Whether nobody has set a new field: they all start empty or switched off. */
export function isUnset(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    value === "" ||
    value === 0 ||
    value === false
  );
}

/** `row` with the new fields only `other` has set. */
export function withNewFields(
  entity: RegisteredSyncEntity,
  row: SyncRow,
  other: SyncRow,
): { row: SyncRow; filled: boolean } {
  const out = { ...row };
  let filled = false;
  for (const field of newFields(entity)) {
    if (entity.readOnlyFields.includes(field)) continue;
    if (!isUnset(row[field]) || isUnset(other[field])) continue;
    out[field] = other[field];
    filled = true;
  }
  return { row: out, filled };
}

/** The row as a version without the new fields has it. */
export function withoutNewFields(
  entity: RegisteredSyncEntity,
  row: SyncRow,
): SyncRow {
  const fresh = newFields(entity);
  return Object.fromEntries(
    Object.entries(row).filter(([field]) => !fresh.has(field)),
  );
}

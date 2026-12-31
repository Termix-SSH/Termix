/**
 * The first sync after this app or its server was updated.
 *
 * An update can add fields to a record. The side that just got them has them
 * empty, with nothing in the feed to say so, and its next edit of the record
 * would clear what the other side has in them. So every record is compared
 * once, and a new field only one side has set is filled in on the other.
 */

import type { SyncRow } from "../../plugins/sdk/backend.js";
import type { RegisteredSyncEntity } from "../../plugins/sync-registry.js";
import { withNewFields, withoutNewFields } from "../new-fields.js";
import type { SyncRecord } from "../records.js";
import { hashOf, type WireRow } from "../store.js";
import { sameValue, sentFields } from "../wire.js";

export interface UpdatedRow {
  /** What this device should hold now. */
  row: SyncRow;
  /** Whether that is something else than it holds. */
  write: boolean;
  /** Whether the server still has to get it. */
  push: boolean;
  /** An edit made here that the server's own newer edit replaces. */
  conflict: boolean;
}

export async function mergeAfterUpdate(
  entity: RegisteredSyncEntity,
  ours: WireRow,
  theirs: { row: SyncRow; revision: number },
  record: Pick<SyncRecord, "hash" | "revision">,
): Promise<UpdatedRow> {
  const edited =
    record.hash !== ours.hash &&
    record.hash !== (await hashOf(entity, withoutNewFields(entity, ours.wire)));
  const moved = theirs.revision !== record.revision;
  const keepOurs = edited && !moved;
  const { row, filled } = keepOurs
    ? withNewFields(entity, ours.wire, theirs.row)
    : withNewFields(entity, theirs.row, ours.wire);
  return {
    row,
    write: sentFields(entity, row).some(
      ([field, value]) => !sameValue(value, ours.wire[field]),
    ),
    push: keepOurs || filled,
    conflict: edited && moved,
  };
}

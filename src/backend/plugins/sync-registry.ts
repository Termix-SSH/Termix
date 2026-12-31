/**
 * Which entities sync between a linked desktop and its server.
 *
 * Core registers its own at boot and a plugin registers its own through
 * ctx.sync, so the list is built rather than hardcoded. The wire names are
 * part of the protocol: records on both sides match on them, so renaming one
 * orphans data.
 *
 * Order is dependency order, not declaration order. A row referencing another
 * entity is resolved by that entity's syncId, so the target has to be written
 * first. That is why every registration carries an explicit order.
 */

import type { DeleteMode } from "../trash/trash.js";
import type {
  SyncEntityRegistration,
  SyncRow,
  SyncWriteEvent,
} from "@termix-ssh/plugin-sdk/backend";

/**
 * Extras for core's own entities and those of its features. A plugin may set
 * the first four.
 */
export interface CoreSyncEntityOptions {
  /** Server-to-desktop only. A desktop never pushes it. */
  readOnly?: boolean;
  /**
   * Builds the user's rows instead of reading `table`, for data that is not
   * a table row the user owns (hosts shared with them, plugin settings).
   * Rows come back already on the wire: plaintext, with a syncId.
   */
  load?: (userId: string) => Promise<SyncRow[]>;
  /**
   * `serialize` for all of a user's rows at once: whatever every row needs is
   * read here, once, and the function it returns serializes one row.
   */
  prepareSerialize?: (
    rows: SyncRow[],
    userId: string,
  ) => Promise<NonNullable<SyncEntityRegistration["serialize"]>>;
  /** Writes an inbound row, for an entity with `load`. */
  write?: (userId: string, wire: SyncRow) => Promise<void>;
  /** Deletes a row by syncId, for an entity with `load`. */
  erase?: (userId: string, syncId: string) => Promise<void>;
  /**
   * Whether `load` would have returned this syncId if it existed. A row
   * `load` cannot see right now (its plugin is off) is not a delete.
   */
  covers?: (syncId: string) => boolean;
  /** Keys kept off the content hash and out of writes. */
  hashIgnore?: readonly string[];
  /** Fields nobody types, so no reason for a conflict on the first sync. */
  mergeIgnore?: readonly string[];
  /**
   * Fields a server checks it stored as pushed. One it stored differently
   * makes the push a conflict carrying the server's row, so the desktop does
   * not keep a value the server refused while both sides read as in sync.
   */
  verifyFields?: readonly string[];
  /** Extra columns to set when an inbound row replaces a stored one. */
  onReplace?: (current: SyncRow, next: SyncRow) => SyncRow;
  /**
   * Fields that make an inbound row the same as a local one that never
   * synced. Linking a device that already has data then takes the server's
   * copy over the local one instead of keeping both.
   */
  matchUnsynced?: readonly string[];
  /**
   * Widens reference lookups past rows the user owns, e.g. a credential
   * shared with them is a valid target for their host's credentialId.
   */
  canReference?: (
    userId: string,
    ownerId: string,
    id: number,
  ) => Promise<boolean>;
}

interface EntityRegistration extends Omit<
  SyncEntityRegistration,
  "remove" | "deserialize" | "afterWrite"
> {
  deserialize?: (
    row: SyncRow,
    resolveId: (entityType: string, syncId: string) => Promise<number | null>,
    userId: string,
  ) => Promise<SyncRow>;
  /** `before` is the row the write replaced, as stored. Core only. */
  afterWrite?: (
    event: SyncWriteEvent & { before?: SyncRow | null },
  ) => Promise<void>;
  /** `mode` says whether core's own records go to the trash. */
  remove?: (row: SyncRow, userId: string, mode?: DeleteMode) => Promise<void>;
}

export interface RegisteredSyncEntity
  extends EntityRegistration, CoreSyncEntityOptions {
  /** Which plugin registered it, or "core". */
  owner: string;
  order: number;
  userColumn: string;
  readOnlyFields: readonly string[];
  encryptedFields: readonly string[];
}

/** What a plugin registration may carry. Anything else is dropped. */
const PLUGIN_KEYS = [
  "type",
  "table",
  "userColumn",
  "encryptedFields",
  "references",
  "order",
  "readOnlyFields",
  "singleton",
  "matchOn",
  "answersTo",
  "shouldSync",
  "permissions",
  "serialize",
  "deserialize",
  "afterWrite",
  "remove",
  "readOnly",
  "load",
  "write",
  "erase",
] as const;

function pluginEntity(entity: EntityRegistration): EntityRegistration {
  const picked: Record<string, unknown> = {};
  for (const key of PLUGIN_KEYS) {
    if (entity[key] !== undefined) picked[key] = entity[key];
  }
  const out = picked as unknown as SyncEntityRegistration & EntityRegistration;
  if (out.load || out.write || out.erase) {
    if (!out.load || !out.write || !out.erase) {
      throw new Error(
        `Sync entity "${entity.type}" needs load, write and erase together`,
      );
    }
    // A plugin only ever syncs its own rows both ways; rows it builds for
    // a user come down as read only copies.
    if (out.readOnly !== true) {
      throw new Error(
        `Sync entity "${entity.type}" with load must be readOnly`,
      );
    }
  } else if (!out.table) {
    throw new Error(`Sync entity "${entity.type}" needs a table or load`);
  }
  return out;
}

const entities = new Map<string, RegisteredSyncEntity>();
const listeners = new Set<() => void>();

/** Core's own entities register under this owner. */
export const CORE_OWNER = "core";

export function registerEntity(
  owner: string,
  entity: EntityRegistration,
  core: CoreSyncEntityOptions = {},
): () => void {
  if (!entity.type) {
    throw new Error("A sync entity needs a type");
  }

  const existing = entities.get(entity.type);
  if (existing && existing.owner !== owner) {
    throw new Error(
      `Sync entity "${entity.type}" is already registered by "${existing.owner}"`,
    );
  }

  const registered: RegisteredSyncEntity = {
    ...(owner === CORE_OWNER ? entity : pluginEntity(entity)),
    ...core,
    owner,
    order: entity.order ?? 100,
    userColumn: entity.userColumn ?? "userId",
    readOnlyFields: entity.readOnlyFields ?? [],
    encryptedFields: entity.encryptedFields ?? [],
  };
  entities.set(entity.type, registered);
  notify();

  return () => {
    // Identity-checked: a plugin that restarted must not revoke the
    // registration its own restart installed.
    if (entities.get(entity.type) === registered) {
      entities.delete(entity.type);
      notify();
    }
  };
}

/**
 * Whether a stored row syncs. A plugin process answers shouldSync with a
 * Promise, so always await this.
 */
export async function rowSyncs(
  entity: Pick<SyncEntityRegistration, "shouldSync">,
  row: Record<string, unknown>,
): Promise<boolean> {
  if (!entity.shouldSync) return true;
  return (await entity.shouldSync(row as never)) !== false;
}

export function getEntity(type: string): RegisteredSyncEntity | undefined {
  const direct = entities.get(type);
  if (direct) return direct;
  for (const entity of entities.values()) {
    if (entity.answersTo?.includes(type)) return entity;
  }
  return undefined;
}

export function hasEntity(type: string): boolean {
  return entities.has(type);
}

/** Every entity, in dependency order. */
export function listEntities(): RegisteredSyncEntity[] {
  return [...entities.values()].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return a.type.localeCompare(b.type);
  });
}

export function listEntityTypes(): string[] {
  return listEntities().map((entity) => entity.type);
}

/** Called whenever the set of entities changes (a plugin came or went). */
export function onEntitiesChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // A listener's failure is its own problem.
    }
  }
}

export function resetSyncRegistry(): void {
  entities.clear();
}

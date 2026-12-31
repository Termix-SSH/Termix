/** Puts trashed rows back with the ids they had. */

import { sql } from "drizzle-orm";
import type { DatabaseContext } from "../database/repositories/database-context.js";
import {
  credentialStorageAllowed,
  stripSecrets,
} from "../hosts/credential-storage.js";
import {
  deleteRow,
  insertRow,
  listColumns,
  listForeignKeys,
  rowExists,
  updateRow,
  type ForeignKey,
  type RawRow,
} from "./raw-rows.js";
import { CREDENTIALS, HOSTS, type TrashPayload } from "./snapshot.js";

/** What could not come back as it was. */
export type TrashNote =
  "parent" | "credential" | "jump" | "shares" | "parts" | "folder" | "secrets";

export class TrashRestoreError extends Error {
  constructor(readonly code: "id_taken" | "failed") {
    super(
      code === "id_taken"
        ? "Something else uses this id now"
        : "Could not restore this",
    );
    this.name = "TrashRestoreError";
  }
}

const SHARE_TABLES = new Set([
  "host_access",
  "shared_host_secrets",
  "shared_host_auth_overrides",
  "credential_access",
  "shared_credential_secrets",
  "folder_access",
]);

/** Copies for the people a share is with, made again from the original. */
const SECRET_COPIES = new Set([
  "shared_host_secrets",
  "shared_credential_secrets",
]);

/** Secret columns by their database names, for the "do not save" setting. */
const SECRET_COLUMNS: Record<string, Record<string, string>> = {
  [HOSTS]: {
    password: "password",
    key: "key",
    key_password: "keyPassword",
    sudo_password: "sudoPassword",
    socks5_password: "socks5Password",
    socks5_proxy_chain: "socks5ProxyChain",
    jump_hosts: "jumpHosts",
  },
  [CREDENTIALS]: {
    password: "password",
    private_key: "privateKey",
    key_password: "keyPassword",
    key: "key",
  },
};

function withoutSecrets(table: string, row: RawRow): RawRow {
  const names = SECRET_COLUMNS[table];
  if (!names) return row;
  const fields = Object.fromEntries(
    Object.entries(names)
      .filter(([column]) => column in row)
      .map(([column, field]) => [field, row[column]]),
  );
  const stripped = stripSecrets(
    table as "ssh_data" | "ssh_credentials",
    fields,
  );
  const out = { ...row };
  for (const [column, field] of Object.entries(names)) {
    if (column in row) out[column] = stripped[field];
  }
  return out;
}

function jumpHostIds(value: unknown): number[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const list = JSON.parse(value);
    return Array.isArray(list)
      ? list
          .map((item) => Number((item as { hostId?: unknown } | null)?.hostId))
          .filter((id) => Number.isInteger(id) && id > 0)
      : [];
  } catch {
    return [];
  }
}

class Restorer {
  readonly notes = new Set<TrashNote>();
  private columns = new Map<string, Set<string>>();
  private keys: ForeignKey[] = [];

  constructor(private readonly context: DatabaseContext) {}

  async load(): Promise<void> {
    this.keys = await listForeignKeys(this.context);
  }

  private async columnsOf(table: string): Promise<Set<string>> {
    let columns = this.columns.get(table);
    if (!columns) {
      columns = await listColumns(this.context, table);
      this.columns.set(table, columns);
    }
    return columns;
  }

  /** The row as this database can take it, or null when it cannot. */
  private async fit(table: string, row: RawRow): Promise<RawRow | null> {
    const columns = await this.columnsOf(table);
    if (columns.size === 0) return null;
    const out: RawRow = Object.fromEntries(
      Object.entries(row).filter(([column]) => columns.has(column)),
    );
    for (const key of this.keys) {
      if (key.table !== table) continue;
      const value = out[key.column];
      if (value === null || value === undefined) continue;
      if (await rowExists(this.context, key.target, key.targetColumn, value)) {
        continue;
      }
      if (key.onDelete !== "null") return null;
      out[key.column] = null;
    }
    return out;
  }

  async insertRoot(table: string, row: RawRow): Promise<void> {
    if (
      (await rowExists(this.context, table, "id", row.id)) ||
      (typeof row.sync_id === "string" &&
        (await rowExists(this.context, table, "sync_id", row.sync_id)))
    ) {
      throw new TrashRestoreError("id_taken");
    }
    const fitted = await this.fit(table, withoutSecrets(table, row));
    if (!fitted) throw new TrashRestoreError("failed");
    if (
      !credentialStorageAllowed() &&
      Object.keys(SECRET_COLUMNS[table] ?? {}).some(
        (column) => (fitted[column] ?? null) !== (row[column] ?? null),
      )
    ) {
      this.notes.add("secrets");
    }
    await insertRow(this.context, table, fitted);
  }

  /** The references that only fit once every row of the restore is in. */
  async settleHost(row: RawRow): Promise<void> {
    if (row.parent_host_id != null) {
      if (await rowExists(this.context, HOSTS, "id", row.parent_host_id)) {
        await updateRow(
          this.context,
          HOSTS,
          row.id,
          { parent_host_id: row.parent_host_id },
          sql`${sql.identifier("parent_host_id")} IS NULL`,
        );
      } else {
        this.notes.add("parent");
      }
    }
    if (
      row.credential_id != null &&
      !(await rowExists(this.context, CREDENTIALS, "id", row.credential_id))
    ) {
      // As deleting the credential leaves the hosts that use it.
      if (row.auth_type === "credential") {
        await updateRow(this.context, HOSTS, row.id, { auth_type: "password" });
      }
      this.notes.add("credential");
    }
    for (const id of jumpHostIds(row.jump_hosts)) {
      if (!(await rowExists(this.context, HOSTS, "id", id))) {
        this.notes.add("jump");
      }
    }
  }

  async insertChild(table: string, row: RawRow): Promise<void> {
    let stored: RawRow = row;
    if (!credentialStorageAllowed()) {
      if (SECRET_COPIES.has(table)) return;
      if (table === "host_protocol_auth") {
        stored = { ...row, password: null, secret_fields: null };
        if (row.password != null || row.secret_fields != null) {
          this.notes.add("secrets");
        }
      }
    }
    const fitted = await this.fit(table, stored);
    try {
      if (!fitted) throw new Error("A row it needs is gone");
      await insertRow(this.context, table, fitted);
    } catch {
      this.notes.add(SHARE_TABLES.has(table) ? "shares" : "parts");
    }
  }

  async link(link: TrashPayload["links"][number]): Promise<void> {
    const columns = await this.columnsOf(link.table);
    if (!columns.has(link.column)) return;
    await updateRow(
      this.context,
      link.table,
      link.id,
      { [link.column]: link.to },
      sql`${sql.identifier(link.column)} IS NULL`,
    );
  }

  /** Gives hosts their login back, unless they got another one since. */
  async login(
    entry: NonNullable<TrashPayload["logins"]>[number],
  ): Promise<void> {
    const columns = await this.columnsOf(HOSTS);
    await updateRow(
      this.context,
      HOSTS,
      entry.hostId,
      Object.fromEntries(
        Object.entries(
          credentialStorageAllowed()
            ? entry.columns
            : {
                ...entry.columns,
                password: null,
                key: null,
                key_password: null,
              },
        ).filter(([column]) => columns.has(column)),
      ),
      sql`${sql.identifier("credential_id")} IS NULL AND ${sql.identifier("auth_type")} = 'password' AND ${sql.identifier("password")} IS NULL AND ${sql.identifier("key")} IS NULL`,
    );
  }
}

/**
 * Restores several records together: the records first, then what refers to
 * them, so hosts that point at each other come back whole. Everything put in
 * is taken out again when one of the records cannot come back.
 */
export async function restoreRows(
  context: DatabaseContext,
  payloads: TrashPayload[],
): Promise<Set<TrashNote>> {
  const restorer = new Restorer(context);
  await restorer.load();
  const roots = payloads.flatMap((payload) => payload.rows.slice(0, 1));
  const inserted: Array<{ table: string; id: unknown }> = [];
  try {
    for (const { table, row } of roots) {
      await restorer.insertRoot(table, row);
      inserted.push({ table, id: row.id });
    }
  } catch (error) {
    for (const { table, id } of inserted.reverse()) {
      await deleteRow(context, table, id).catch(() => undefined);
    }
    throw error;
  }
  for (const { table, row } of roots) {
    if (table === HOSTS) await restorer.settleHost(row);
  }
  for (const payload of payloads) {
    for (const { table, row } of payload.rows.slice(1)) {
      await restorer.insertChild(table, row);
    }
  }
  for (const payload of payloads) {
    for (const link of payload.links) await restorer.link(link);
    for (const login of payload.logins ?? []) await restorer.login(login);
  }
  return restorer.notes;
}

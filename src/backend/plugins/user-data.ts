/**
 * A user's rows in plugin tables, for the per-user exports and imports.
 *
 * Any table a running feature declared with a refUser column belongs to a
 * user, so it travels with that user's export. Sealed values are opened into
 * the export file, like host passwords, and sealed again with the importing
 * server's keys.
 */

import { sql } from "drizzle-orm";
import { columnName, createTableSql } from "@termix-ssh/plugin-sdk/ddl";
import { prefixedTableName } from "@termix-ssh/plugin-sdk/db";
import type { PluginTableDefinition } from "@termix-ssh/plugin-sdk/db";
import { runStatement, selectRows } from "../crypto/migration/raw-rows.js";
import { listAllTables } from "./data.js";
import {
  PLUGIN_SEAL_PREFIX,
  sealForPlugin,
  unsealForPlugin,
} from "./plugin-seal.js";
import {
  idColumns,
  idsFor,
  rewriteJsonColumns,
  type IdMap,
  type ImportedIds,
} from "./user-data-links.js";
import { getErrorMessage } from "../utils/error-message.js";

/** Marks a value in an export file that is to be sealed again on import. */
const TO_SEAL = "psplain:v1:";

/**
 * Rows that never come in from a file: they give access, sign someone in or
 * describe something running on the server the file came from.
 */
export const NOT_IMPORTED = new Set([
  "p_snippets_snippet_access",
  "p_session_sharing_shares",
  "p_file_manager_uploads",
  "p_totp_enrollments",
  "p_webauthn_credentials",
  "p_webauthn_factors",
  // Waiting deliveries, which would go out again.
  "p_alerts_held",
  "p_alerts_followups",
  // Short lived certificates and tokens.
  "p_opkssh_tokens",
  "p_vault_tokens",
  "p_vault_certs",
  // Links between this server and others.
  "p_sync_devices",
  "p_sync_sites",
  "p_sync_web_accounts",
]);

interface UserOwnedTable {
  pluginId: string;
  /** The physical table name, p_<id>_<name>. */
  table: string;
  /** The legacy core name the table adopted, for older export files. */
  legacyName?: string;
  userColumn: string;
  /** Other refUser columns, such as a grantee or the user who shared. */
  otherUserColumns: string[];
  /** refHost columns. */
  hostColumns: string[];
  /** Plain numbers naming a row of another table, such as snippet_id. */
  looseColumns: string[];
  /** Columns that travel, as SQL names. Auto ids and secrets do not. */
  columns: string[];
  /** The auto id, which the file carries so other rows can point at it. */
  idColumn?: string;
  /** Sealed columns, which travel opened. */
  secretColumns: string[];
  /** The owner column is the primary key: one row per user. */
  userIsKey: boolean;
  definition: PluginTableDefinition;
}

/** Tables that name their owner without a refUser column. */
const PLAIN_OWNER_COLUMNS: Record<string, string> = {
  p_docker_git_stacks: "userId",
};

export function listUserOwnedTables(): UserOwnedTable[] {
  const owned: UserOwnedTable[] = [];
  for (const { pluginId, definition } of listAllTables()) {
    const entries = Object.entries(definition.columns);
    const table = prefixedTableName(pluginId, definition.name);
    const plain = PLAIN_OWNER_COLUMNS[table];
    const user = entries.find(([property, column]) =>
      plain ? property === plain : column.type === "refUser",
    );
    if (!user) continue;
    owned.push({
      pluginId,
      table,
      legacyName: definition.adopts,
      userColumn: columnName(user[0], user[1]),
      otherUserColumns: entries
        .filter(([, column]) => column.type === "refUser")
        .slice(1)
        .map(([property, column]) => columnName(property, column)),
      hostColumns: entries
        .filter(([, column]) => column.type === "refHost")
        .map(([property, column]) => columnName(property, column)),
      looseColumns: entries
        .filter(([, column]) => column.type === "integer")
        .map(([property, column]) => columnName(property, column))
        .filter((column) => column.endsWith("_id")),
      // The owner column always travels, even as the key; import rewrites it.
      columns: entries
        .filter(
          ([, column]) =>
            column === user[1] ||
            (column.type !== "id" && column.type !== "encryptedText"),
        )
        .map(([property, column]) => columnName(property, column)),
      idColumn: entries
        .filter(([, column]) => column.type === "id")
        .map(([property, column]) => columnName(property, column))[0],
      secretColumns: entries
        .filter(([, column]) => column.type === "encryptedText")
        .map(([property, column]) => columnName(property, column)),
      userIsKey: !!user[1].primaryKey,
      definition,
    });
  }
  return owned;
}

type Row = Record<string, unknown>;

async function readOwnedRows(
  owned: UserOwnedTable,
  userId: string,
): Promise<Row[]> {
  try {
    return await selectRows<Row>(
      sql`SELECT ${sql.join(
        owned.columns.map((column) => sql.identifier(column)),
        sql`, `,
      )} FROM ${sql.identifier(owned.table)} WHERE ${sql.identifier(
        owned.userColumn,
      )} = ${userId}`,
    );
  } catch {
    // The plugin's migration has not created the table yet.
    return [];
  }
}

const yieldToEventLoop = () =>
  new Promise<void>((resolve) => setImmediate(resolve));

/** The user's rows in every user-owned plugin table, keyed by table. */
export async function readUserPluginRows(
  userId: string,
): Promise<Record<string, Row[]>> {
  const result: Record<string, Row[]> = {};
  for (const owned of listUserOwnedTables()) {
    const rows = await readOwnedRows(owned, userId);
    if (rows.length > 0) result[owned.table] = rows;
    await yieldToEventLoop();
  }
  return result;
}

interface SqliteLike {
  exec(source: string): unknown;
  prepare(source: string): {
    run(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  transaction?(fn: (rows: Row[]) => void): (rows: Row[]) => unknown;
}

const INSERT_CHUNK = 2000;

/** The row as the file carries it: sealed values opened and marked. */
async function openSealed(owned: UserOwnedTable, row: Row): Promise<Row> {
  const out = { ...row };
  for (const [column, value] of Object.entries(out)) {
    const sealed =
      typeof value === "string" && value.startsWith(PLUGIN_SEAL_PREFIX);
    if (!sealed && !owned.secretColumns.includes(column)) continue;
    const plain = await unsealForPlugin(owned.pluginId, value);
    if (plain !== null) out[column] = TO_SEAL + plain;
    else if (!sealed) out[column] = null;
  }
  return out;
}

/** Ids travel so rows can name each other, secrets so they are not lost. */
async function readExportRows(
  owned: UserOwnedTable,
  userId: string,
): Promise<{ columns: string[]; rows: Row[] }> {
  if (NOT_IMPORTED.has(owned.table)) {
    return { columns: owned.columns, rows: await readOwnedRows(owned, userId) };
  }
  const columns = [
    ...(owned.idColumn ? [owned.idColumn] : []),
    ...owned.columns,
    ...owned.secretColumns,
  ];
  const rows = await readOwnedRows({ ...owned, columns }, userId);
  const opened: Row[] = [];
  for (const row of rows) opened.push(await openSealed(owned, row));
  return { columns, rows: opened };
}

/**
 * Writes the user's plugin rows into a SQLite export file. One table at a
 * time, in chunked transactions with a yield between them: history tables
 * (command history, health checks) can hold many thousands of rows, and the
 * export runs on the thread that serves every other request.
 */
export async function writeUserPluginTables(
  exportDb: SqliteLike,
  userId: string,
): Promise<number> {
  let written = 0;
  for (const owned of listUserOwnedTables()) {
    const { columns, rows } = await readExportRows(owned, userId);
    if (!rows.length) continue;
    for (const statement of createTableSql(
      "sqlite",
      owned.pluginId,
      owned.definition,
    )) {
      exportDb.exec(statement);
    }
    const insert = exportDb.prepare(
      `INSERT INTO "${owned.table}" (${columns
        .map((column) => `"${column}"`)
        .join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    );
    const writeChunk = (chunk: Row[]) => {
      for (const row of chunk) {
        insert.run(...columns.map((column) => toSqlite(row[column])));
      }
    };
    const runChunk = exportDb.transaction
      ? exportDb.transaction(writeChunk)
      : writeChunk;
    for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
      const chunk = rows.slice(start, start + INSERT_CHUNK);
      runChunk(chunk);
      written += chunk.length;
      await yieldToEventLoop();
    }
  }
  return written;
}

function toSqlite(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value;
}

interface PluginRowsImport {
  imported: number;
  skipped: number;
  errors: string[];
}

/** An id in the file to ours, for the rows that were already imported. */
interface PreparedRow {
  values: Row;
  /** Columns naming a row of the same table, filled in once all are here. */
  later: Array<[column: string, fileId: unknown]>;
}

const isEmpty = (value: unknown) => value === null || value === undefined;

/**
 * Whether a row from an import file may be written as `userId`. The file is
 * user input, so a reference to anyone else's user or host is not trusted:
 * other user columns must point back at the row's own owner, and host columns
 * at a host the importing user owns.
 */
async function rowReferencesAllowed(
  owned: UserOwnedTable,
  source: Row,
  values: Row,
  userId: string,
): Promise<boolean> {
  const owner = source[owned.userColumn];
  for (const column of owned.otherUserColumns) {
    const value = source[column];
    if (!isEmpty(value) && value !== owner) return false;
  }
  // Ids are given out again on import, so a plain id names someone else's row.
  const links = idColumns(owned.table);
  if (
    owned.looseColumns.some(
      (column) => !links[column] && !isEmpty(source[column]),
    )
  ) {
    return false;
  }
  for (const column of owned.hostColumns) {
    const value = values[column];
    if (isEmpty(value)) continue;
    const rows = await selectRows(
      sql`SELECT 1 FROM ${sql.identifier("ssh_data")} WHERE ${sql.identifier(
        "id",
      )} = ${value} AND ${sql.identifier("user_id")} = ${userId} LIMIT 1`,
    );
    if (rows.length === 0) return false;
  }
  return true;
}

/** Swaps the file's ids for ours. False when a row cannot keep a link. */
function relinkRow(
  owned: UserOwnedTable,
  row: PreparedRow,
  ids: ImportedIds | null,
): boolean {
  const links = { ...idColumns(owned.table) };
  if (ids) {
    for (const column of owned.hostColumns) links[column] ??= "hosts";
  }
  for (const [column, target] of Object.entries(links)) {
    const fileId = row.values[column];
    if (isEmpty(fileId)) continue;
    if (target === owned.table) {
      row.later.push([column, fileId]);
      row.values[column] = null;
      continue;
    }
    const ours = ids ? idsFor(target, ids).get(fileId) : undefined;
    // A folder that did not come along leaves the row outside of it.
    if (ours === undefined && column !== "folder_id") return false;
    row.values[column] = ours ?? null;
  }
  return true;
}

/** Seals opened secrets with this server's keys. */
async function sealValues(owned: UserOwnedTable, values: Row): Promise<void> {
  for (const [column, value] of Object.entries(values)) {
    if (typeof value === "string" && value.startsWith(TO_SEAL)) {
      values[column] = await sealForPlugin(
        owned.pluginId,
        value.slice(TO_SEAL.length),
      );
    }
  }
}

/** A channel is checked like one saved by hand. */
async function channelAllowed(table: string, values: Row): Promise<boolean> {
  if (table !== "p_alerts_channels" || typeof values.config !== "string") {
    return true;
  }
  if (!values.config.startsWith(TO_SEAL)) return true;
  const { validateChannelConfig } =
    await import("../features/alerts/senders.js");
  try {
    const config = JSON.parse(values.config.slice(TO_SEAL.length));
    return !validateChannelConfig(values.type as never, config);
  } catch {
    return false;
  }
}

/** What to write for a row of the file, or null to leave it out. */
async function prepareRow(
  owned: UserOwnedTable,
  source: Row,
  userId: string,
  ids: ImportedIds | null,
): Promise<PreparedRow | null> {
  const owner = source[owned.userColumn];
  const values: Row = {};
  for (const column of [...owned.columns, ...owned.secretColumns]) {
    if (column === owned.userColumn) values[column] = userId;
    else if (source[column] === undefined) continue;
    else if (
      owned.otherUserColumns.includes(column) &&
      source[column] === owner
    ) {
      values[column] = userId;
    } else values[column] = source[column];
  }
  // Sharing needs a permission, so a file never turns it on.
  if ("shared" in values) values.shared = 0;
  const row: PreparedRow = { values, later: [] };
  if (!relinkRow(owned, row, ids)) return null;
  if (!(await rowReferencesAllowed(owned, source, row.values, userId))) {
    return null;
  }
  if (ids) row.values = await rewriteJsonColumns(owned.table, row.values, ids);
  if (!(await channelAllowed(owned.table, row.values))) return null;
  return row;
}

/** A row the user already has that matches this one, with its id. */
async function findRow(
  owned: UserOwnedTable,
  values: Row,
): Promise<{ id?: unknown } | null> {
  // Sealed text differs every time, and sharing is not the file's to say.
  const matchOn = owned.userIsKey
    ? [owned.userColumn]
    : Object.keys(values).filter(
        (column) =>
          column !== "shared" &&
          !owned.secretColumns.includes(column) &&
          !String(values[column]).startsWith(TO_SEAL) &&
          idColumns(owned.table)[column] !== owned.table,
      );
  const rows = await selectRows<{ id?: unknown }>(
    sql`SELECT ${sql.identifier(owned.idColumn ?? owned.userColumn)} AS ${sql.identifier(
      "id",
    )} FROM ${sql.identifier(owned.table)} WHERE ${sql.join(
      matchOn.map((column) => {
        const value = values[column];
        return value === null
          ? sql`${sql.identifier(column)} IS NULL`
          : sql`${sql.identifier(column)} = ${value}`;
      }),
      sql` AND `,
    )} ORDER BY 1 DESC LIMIT 1`,
  );
  return rows[0] ?? null;
}

async function insertRow(owned: UserOwnedTable, values: Row): Promise<void> {
  const columns = Object.keys(values);
  await runStatement(
    sql`INSERT INTO ${sql.identifier(owned.table)} (${sql.join(
      columns.map((column) => sql.identifier(column)),
      sql`, `,
    )}) VALUES (${sql.join(
      columns.map((column) => sql`${values[column]}`),
      sql`, `,
    )})`,
  );
}

async function setColumn(
  owned: UserOwnedTable,
  id: unknown,
  column: string,
  value: unknown,
): Promise<void> {
  await runStatement(
    sql`UPDATE ${sql.identifier(owned.table)} SET ${sql.identifier(
      column,
    )} = ${value} WHERE ${sql.identifier(owned.idColumn ?? "id")} = ${id}`,
  );
}

function readImportRows(
  importDb: SqliteLike,
  owned: UserOwnedTable,
): Row[] | null {
  for (const name of [owned.table, owned.legacyName].filter(Boolean)) {
    try {
      return importDb.prepare(`SELECT * FROM "${name}"`).all() as Row[];
    } catch {
      // not in this file under that name
    }
  }
  return null;
}

async function importTable(
  owned: UserOwnedTable,
  rows: Row[],
  userId: string,
  ids: ImportedIds | null,
  summary: PluginRowsImport,
): Promise<void> {
  const own: IdMap = new Map();
  ids?.rows.set(owned.table, own);
  const later: Array<{ id: unknown; column: string; fileId: unknown }> = [];

  for (const source of rows) {
    try {
      const row = await prepareRow(owned, source, userId, ids);
      if (!row) {
        summary.skipped++;
        continue;
      }
      const fileId = source[owned.idColumn ?? ""];
      const existing = await findRow(owned, row.values);
      if (existing) {
        if (!isEmpty(fileId)) own.set(fileId, existing.id);
        summary.skipped++;
        continue;
      }
      await sealValues(owned, row.values);
      await insertRow(owned, row.values);
      summary.imported++;
      if (isEmpty(fileId)) continue;
      const created = await findRow(owned, row.values);
      if (!created) continue;
      own.set(fileId, created.id);
      for (const [column, target] of row.later) {
        later.push({ id: created.id, column, fileId: target });
      }
    } catch (error) {
      summary.errors.push(
        `${owned.table} import error: ${getErrorMessage(error)}`,
      );
    }
  }

  for (const { id, column, fileId } of later) {
    const target = own.get(fileId);
    if (target !== undefined) await setColumn(owned, id, column, target);
  }
}

/**
 * Copies plugin rows from an import file into this server as `userId`. A row
 * matching one the user already has is skipped, and so is one that points at
 * another user, at a host the importer does not own or at a row the file does
 * not hold. Files from before 2.9 carry the legacy table names, which are read
 * too. `ids` says what each host and credential in the file became, takes the
 * new row ids, and without it a row keeps its host number, if that is one
 * of the user's.
 */
export async function importUserPluginRows(
  importDb: SqliteLike,
  userId: string,
  ids: ImportedIds | null = null,
): Promise<PluginRowsImport> {
  const summary: PluginRowsImport = { imported: 0, skipped: 0, errors: [] };
  for (const owned of listUserOwnedTables()) {
    if (NOT_IMPORTED.has(owned.table)) continue;
    const rows = readImportRows(importDb, owned);
    if (rows) await importTable(owned, rows, userId, ids, summary);
  }
  return summary;
}

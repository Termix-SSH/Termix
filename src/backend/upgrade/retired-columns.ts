/**
 * Drops the 2.8 columns that moved elsewhere, once nothing is left in them:
 *
 * - ssh_data's RDP, VNC and Telnet logins, now in host_protocol_auth
 * - users.totp_*, now in the totp feature's table
 *
 * Some values only move when their owner signs in with a password
 * (protocol-auth-migration.ts, totp-migration.ts), so the columns stay until
 * the last one has. Postgres and MySQL also have them in a new database,
 * because the 26.10.0 baseline makes them, and lose them on the first start.
 *
 * Needed while databases from 26.10 to 26.12 can be opened.
 */

import { sql } from "drizzle-orm";
import { databaseLogger } from "../logging/logger.js";
import { getDb } from "../database/db/connection.js";
import { resolveDatabaseDialect } from "../database/db/dialect.js";
import { dropMysqlForeignKeys } from "../database/db/remote-upgrade.js";
import { createCurrentSettingsRepository } from "../database/repositories/factory.js";
import { runStatement, selectRows } from "../crypto/migration/raw-rows.js";
import { getErrorMessage } from "../utils/error-message.js";
import { copiedMarker } from "./protocol-auth-migration.js";
import { totpLeftToMove } from "./totp-migration.js";

/** `domain` was the login domain before each protocol had its own. */
const PROTOCOL_COLUMNS = [
  "rdp_user",
  "rdp_password",
  "rdp_domain",
  "rdp_credential_id",
  "rdp_auth_type",
  "vnc_user",
  "vnc_password",
  "vnc_credential_id",
  "vnc_auth_type",
  "telnet_user",
  "telnet_password",
  "telnet_credential_id",
  "telnet_auth_type",
  "domain",
];
const TOTP_COLUMNS = ["totp_enabled", "totp_secret", "totp_backup_codes"];
export const MOVED_COLUMNS: Record<string, string[]> = {
  ssh_data: PROTOCOL_COLUMNS,
  users: TOTP_COLUMNS,
};

/** What SQLite, Postgres and MySQL say about a column that is not there. */
const NO_COLUMN = /no such column|does not exist|unknown column/i;

async function present(table: string, columns: string[]): Promise<string[]> {
  const found: string[] = [];
  for (const column of columns) {
    try {
      await selectRows(
        sql`SELECT ${sql.identifier(column)} FROM ${sql.identifier(table)} WHERE 1 = 0`,
      );
      found.push(column);
    } catch (error) {
      // Any other failure is not proof that it is gone.
      const { cause } = error as Error;
      const text = `${getErrorMessage(error)} ${cause ? getErrorMessage(cause) : ""}`;
      if (!NO_COLUMN.test(text)) throw error;
    }
  }
  return found;
}

async function loginsLeftToMove(): Promise<boolean> {
  const logins = PROTOCOL_COLUMNS.filter((column) => column !== "domain");
  // A database made by 2.9 or later on SQLite only ever had the domain.
  if ((await present("ssh_data", logins)).length === 0) return false;
  const settings = createCurrentSettingsRepository();
  const owners = await selectRows<{ user_id: string }>(
    sql`SELECT DISTINCT user_id FROM ssh_data`,
  );
  for (const { user_id } of owners) {
    if ((await settings.get(copiedMarker(user_id))) !== "done") return true;
  }
  return false;
}

async function dropColumns(table: string, columns: string[]): Promise<void> {
  for (const column of columns) {
    if (resolveDatabaseDialect() === "mysql") {
      await dropMysqlForeignKeys(
        getDb() as unknown as Parameters<typeof dropMysqlForeignKeys>[0],
        table,
        column,
      );
    }
    await runStatement(
      sql`ALTER TABLE ${sql.identifier(table)} DROP COLUMN ${sql.identifier(column)}`,
    );
  }
  databaseLogger.info(`Dropped ${columns.length} old column(s) of ${table}`, {
    operation: "retired_columns",
    columns: columns.join(", "),
  });
}

export async function dropMovedColumns(): Promise<void> {
  const groups: Array<[string, string[], () => Promise<boolean>]> = [
    ["ssh_data", PROTOCOL_COLUMNS, loginsLeftToMove],
    ["users", TOTP_COLUMNS, totpLeftToMove],
  ];
  for (const [table, columns, leftToMove] of groups) {
    try {
      const old = await present(table, columns);
      if (old.length === 0 || (await leftToMove())) continue;
      await dropColumns(table, old);
    } catch (error) {
      databaseLogger.warn(`Could not drop old columns of ${table}`, {
        operation: "retired_columns",
        error: getErrorMessage(error),
      });
    }
  }
}

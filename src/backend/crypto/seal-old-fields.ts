import { getCurrentRepositorySqlite } from "../database/repositories/factory.js";
import { LazyFieldEncryption } from "./lazy-field-encryption.js";

/** The secret columns of each table, and the field name each is sealed under. */
const SECRET_COLUMNS = {
  ssh_data: {
    password: "password",
    key: "key",
    key_password: "keyPassword",
    sudo_password: "sudoPassword",
    socks5_password: "socks5Password",
  },
  ssh_credentials: {
    password: "password",
    key: "key",
    key_password: "keyPassword",
    private_key: "privateKey",
    public_key: "publicKey",
  },
} as const;

type Sqlite = ReturnType<typeof getCurrentRepositorySqlite>;

/**
 * Seals the host and credential secrets a very old SQLite database still
 * holds in the open. Returns how many rows changed.
 */
export function sealOldFields(
  userId: string,
  key: Buffer,
  db: Sqlite = getCurrentRepositorySqlite(),
): number {
  let changed = 0;
  for (const [table, columns] of Object.entries(SECRET_COLUMNS)) {
    const names = Object.keys(columns).map((name) => `"${name}"`);
    const rows = db
      .prepare(`SELECT id, ${names.join(", ")} FROM ${table} WHERE user_id = ?`)
      .all(userId) as Array<Record<string, string | null> & { id: number }>;
    for (const row of rows) {
      const sealed = Object.entries(columns).flatMap(([column, field]) => {
        const value = row[column];
        if (!value) return [];
        const next = LazyFieldEncryption.sealField(
          value,
          key,
          String(row.id),
          field,
        );
        return next === value ? [] : [[column, next]];
      });
      if (sealed.length === 0) continue;
      const set = sealed.map(([column]) => `"${column}" = ?`).join(", ");
      db.prepare(
        `UPDATE ${table} SET ${set}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      ).run(...sealed.map(([, value]) => value), row.id);
      changed++;
    }
  }
  return changed;
}

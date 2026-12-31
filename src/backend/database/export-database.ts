import Database from "better-sqlite3";
import { writeHostDefaultsToExport } from "../hosts/defaults/user-export.js";
import { toPortableLogins } from "../hosts/protocol-auth/protocol-auth.js";
import { listProtocolLoginsForHosts } from "../hosts/protocol-auth/logins.js";
import { writeUserPluginTables } from "../plugins/user-data.js";
import { decryptSystemSecret } from "../crypto/system-secret-crypto.js";
import { selectExportableSettings } from "./export-settings.js";
import { writeUserExtras } from "./user-extras.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentPluginSettingsRepository,
  createCurrentSettingsRepository,
  createCurrentSshCredentialUsageRepository,
} from "./repositories/factory.js";

const EXPORT_TABLES = `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE ssh_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    connection_type TEXT NOT NULL DEFAULT 'ssh',
    name TEXT,
    ip TEXT NOT NULL,
    port INTEGER NOT NULL,
    username TEXT NOT NULL,
    folder TEXT,
    parent_host_id INTEGER,
    tags TEXT,
    pin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER,
    auth_type TEXT NOT NULL,
    force_keyboard_interactive TEXT,
    password TEXT,
    key TEXT,
    key_password TEXT,
    key_type TEXT,
    sudo_password TEXT,
    credential_id INTEGER,
    override_credential_username INTEGER,
    jump_hosts TEXT,
    status_check_enabled INTEGER NOT NULL DEFAULT 1,
    status_check_interval INTEGER,
    ssh_options TEXT,
    notes TEXT,
    custom_fields TEXT,
    careful INTEGER NOT NULL DEFAULT 0,
    color TEXT,
    icon TEXT,
    enable_ssh INTEGER NOT NULL DEFAULT 1,
    ssh_port INTEGER,
    use_socks5 INTEGER,
    socks5_host TEXT,
    socks5_port INTEGER,
    socks5_username TEXT,
    socks5_password TEXT,
    socks5_proxy_chain TEXT,
    port_knock_sequence TEXT,
    share_ssh_auth INTEGER,
    connection_origin TEXT,
    host_key_fingerprint TEXT,
    host_key_type TEXT,
    host_key_algorithm TEXT,
    host_key_first_seen TEXT,
    host_key_last_verified TEXT,
    host_key_changed_count INTEGER,
    host_key_changed_at TEXT,
    sync_id TEXT,
    default_overrides TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE plugin_settings (
    plugin_id TEXT NOT NULL,
    host_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT
  );

  CREATE TABLE host_protocol_auth (
    host_id INTEGER NOT NULL,
    protocol TEXT NOT NULL,
    auth_type TEXT NOT NULL,
    credential_id INTEGER,
    username TEXT,
    password TEXT,
    fields TEXT
  );

  CREATE TABLE ssh_credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    folder TEXT,
    tags TEXT,
    auth_type TEXT NOT NULL,
    username TEXT,
    password TEXT,
    key TEXT,
    private_key TEXT,
    public_key TEXT,
    key_password TEXT,
    key_type TEXT,
    detected_key_type TEXT,
    cert_public_key TEXT,
    secret_changed_at TEXT,
    secret_reminder TEXT,
    usage_count INTEGER NOT NULL DEFAULT 0,
    last_used TEXT,
    pin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE ssh_credential_usage (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    credential_id INTEGER NOT NULL,
    host_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    used_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

interface ExportColumn {
  name: string;
  notnull: 0 | 1;
}

/** Adds records to an export table, one value per column it has. */
function insertRecords(
  db: Database.Database,
  table: string,
  records: Array<Record<string, unknown>>,
): void {
  const columns = db
    .prepare('SELECT name, "notnull" FROM pragma_table_info(?)')
    .all(table) as ExportColumn[];
  const names = columns.map(({ name }) => name).join(", ");
  const marks = columns.map(() => "?").join(", ");
  const insert = db.prepare(
    `INSERT INTO ${table} (${names}) VALUES (${marks})`,
  );
  const fields = columns.map(({ name, notnull }) => ({
    field: name.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()),
    required: notnull === 1,
  }));
  for (const record of records) {
    insert.run(
      fields.map(({ field, required }) => {
        const value = record[field];
        if (typeof value === "boolean") return value ? 1 : 0;
        return value === "" && !required ? null : (value ?? null);
      }),
    );
  }
}

/** A secret setting's stored JSON, with the value inside it readable. */
async function openSecretSetting(stored: string): Promise<string> {
  const sealed: unknown = JSON.parse(stored);
  return typeof sealed === "string"
    ? JSON.stringify(await decryptSystemSecret(sealed))
    : stored;
}

/** Writes what a user owns to a new SQLite file, with secrets in plain text. */
export async function writeExportDatabase(
  file: string,
  user: { id: string; username: string; isAdmin: boolean },
): Promise<void> {
  const db = new Database(file);
  try {
    // A scratch file: without these every row is its own synced commit, and
    // plugin rows may point at hosts the export leaves out.
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.pragma("foreign_keys = OFF");
    db.exec(EXPORT_TABLES);

    insertRecords(db, "users", [
      { ...user, passwordHash: "[EXPORTED_USER_NO_PASSWORD]" },
    ]);

    const hosts = await createCurrentHostRepository().listDecryptedByUserId(
      user.id,
    );
    insertRecords(db, "ssh_data", hosts);

    // Host-scope plugin settings travel with their hosts. Secrets are opened,
    // since the importing server does not have this server's key.
    const pluginSettings =
      await createCurrentPluginSettingsRepository().getAllForScopeIds(
        "host",
        hosts.map((host) => String(host.id)),
      );
    insertRecords(
      db,
      "plugin_settings",
      await Promise.all(
        pluginSettings.map(async (row) => ({
          ...row,
          value:
            row.encrypted && row.value !== null
              ? await openSecretSetting(row.value)
              : row.value,
          hostId: Number(row.scopeId),
        })),
      ),
    );

    // Plugin protocol logins, decrypted like the host's own secrets.
    const logins = await listProtocolLoginsForHosts(
      hosts.map((host) => host.id),
      user.id,
    );
    insertRecords(
      db,
      "host_protocol_auth",
      [...logins].flatMap(([hostId, rows]) =>
        Object.entries(toPortableLogins(rows)).map(([protocol, login]) => ({
          ...login,
          hostId,
          protocol,
          fields: JSON.stringify(login.fields),
        })),
      ),
    );

    insertRecords(
      db,
      "ssh_credentials",
      await createCurrentCredentialRepository().listDecryptedByUserId(user.id),
    );

    // Rows the user owns in plugin tables travel with the export.
    await writeUserPluginTables(db, user.id);

    insertRecords(
      db,
      "ssh_credential_usage",
      await createCurrentSshCredentialUsageRepository().listByUserId(user.id),
    );
    const settings = await createCurrentSettingsRepository().listAll();
    insertRecords(
      db,
      "settings",
      selectExportableSettings(settings, user.isAdmin).map((row) => ({
        ...row,
      })),
    );
    await writeHostDefaultsToExport(db, user.id);
    await writeUserExtras(db, user.id);
  } finally {
    db.close();
  }
}

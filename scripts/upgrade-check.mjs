/**
 * Runs the real startup over a copy of a 26.12.2 database on Postgres or MySQL
 * and checks nothing was lost. With "refuse" it first makes the copy look like
 * one from before 26.10 and checks it is turned away untouched.
 *
 * Run through scripts/upgrade-check.sh, which starts the servers and loads the
 * copies:
 *   tsx scripts/upgrade-check.mjs <upgrade|refuse> <postgres|mysql> <url>
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { getTableColumns, getTableName, is, sql, Table } from "drizzle-orm";

const [mode, dialect, url] = process.argv.slice(2);
if (
  !["upgrade", "refuse"].includes(mode) ||
  !["postgres", "mysql"].includes(dialect) ||
  !url
) {
  console.error(
    "usage: tsx scripts/upgrade-check.mjs <upgrade|refuse> <postgres|mysql> <url>",
  );
  process.exit(2);
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const keys = JSON.parse(
  fs.readFileSync(
    path.join(ROOT, "src/backend/tests/fixtures/upgrade/keys.json"),
    "utf8",
  ),
);
/** sha256 of the password the 26.12.2 databases keep for prod-deploy-password. */
const DEPLOY_PASSWORD =
  "1079719404d627d7dcef990622570da2262e31e500ac446549d149d09240d65a";

const { drizzle } = await import(
  dialect === "postgres" ? "drizzle-orm/node-postgres" : "drizzle-orm/mysql2"
);
const db = drizzle(url);
const rows = (result) =>
  Array.isArray(result) ? result[0] : (result.rows ?? []);
// Written with Postgres quoting; MySQL gets backticks.
const exec = async (text) =>
  rows(
    await db.execute(
      sql.raw(dialect === "postgres" ? text : text.replace(/"/g, "`")),
    ),
  );
const schemaName = dialect === "postgres" ? "current_schema()" : "DATABASE()";

let failures = 0;
const check = (label, ok, detail) => {
  if (!ok) failures++;
  console.log(
    `  ${ok ? "ok  " : "FAIL"}  ${label}${ok ? "" : ` ${JSON.stringify(detail)}`}`,
  );
};

/** Every table with its row count, and every column. */
async function look() {
  const columns = (
    await exec(
      `SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = ${schemaName} ORDER BY table_name, column_name`,
    )
  ).map((row) => `${row.t}.${row.c}`);
  const counts = {};
  for (const table of new Set(columns.map((key) => key.split(".")[0]))) {
    const [row] = await exec(`SELECT COUNT(*) AS n FROM "${table}"`);
    counts[table] = Number(row.n);
  }
  return { columns, counts };
}

process.env.DATABASE_DIALECT = dialect;
process.env.DATABASE_URL = url;
process.env.DRIZZLE_MIGRATIONS_DIR = path.join(ROOT, "drizzle");
process.env.VERSION = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8"),
).version;
process.env.ENCRYPTION_KEY = keys[`26.12.2-${dialect}`];
process.env.DATABASE_KEY = crypto.randomBytes(32).toString("hex");
process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");

if (mode === "refuse") {
  // 26.10.0 added this column, and the start check looks for it.
  await exec(`ALTER TABLE "sessions" DROP COLUMN "external_session_ref"`);
}
const before = await look();
const { initializeDatabase } = await load("src/backend/database/db/index.ts");

if (mode === "refuse") {
  const { TOO_OLD_DATABASE_ERROR } = await load(
    "src/backend/database/db/upgrade-guard.ts",
  );
  const message = await initializeDatabase().then(
    () => "it started",
    (error) => error.message,
  );
  check("turned away", message === TOO_OLD_DATABASE_ERROR, message);
  const after = await look();
  check(
    "nothing changed",
    JSON.stringify(after) === JSON.stringify(before),
    after,
  );
} else {
  const { runCoreBootMigrations } = await load("src/backend/boot.ts");
  const { dropMovedColumns } = await load(
    "src/backend/upgrade/retired-columns.ts",
  );
  const start = async () => {
    await initializeDatabase();
    await runCoreBootMigrations();
    await dropMovedColumns();
  };

  // An account that has not signed in since 2.8: its key only opens with its
  // password, so its old RDP login can't move yet and has to stay.
  const [{ user_id: owner, id: host }] = await exec(
    `SELECT "user_id", "id" FROM "ssh_data" ORDER BY "id" LIMIT 1`,
  );
  const dekKey = `user_dek_v3_${owner}`;
  const renameKey = (from, to) =>
    exec(`UPDATE "settings" SET "key" = '${to}' WHERE "key" = '${from}'`);
  await renameKey(dekKey, "upgrade_check_dek");
  await exec(
    `DELETE FROM "settings" WHERE "key" = 'protocol_auth_copied_v1:${owner}'`,
  );
  await exec(
    `INSERT INTO "settings" ("key", "value") VALUES ('user_kek_salt_${owner}', '{}')`,
  );
  await exec(
    `DELETE FROM "host_protocol_auth" WHERE "host_id" = ${host} AND "protocol" = 'rdp'`,
  );
  await exec(
    `UPDATE "ssh_data" SET "rdp_user" = 'old-admin', "rdp_auth_type" = 'direct' WHERE "id" = ${host}`,
  );
  await start();
  const [waiting] = await exec(
    `SELECT "rdp_user" FROM "ssh_data" WHERE "id" = ${host}`,
  );
  check(
    "an old login that can't move yet stays",
    waiting?.rdp_user === "old-admin",
    waiting,
  );

  await exec(`DELETE FROM "settings" WHERE "key" = 'user_kek_salt_${owner}'`);
  await renameKey("upgrade_check_dek", dekKey);
  before.counts.host_protocol_auth =
    Number(
      (await exec(`SELECT COUNT(*) AS n FROM "host_protocol_auth"`))[0].n,
    ) + 1;
  await start();
  const [moved] = await exec(
    `SELECT "username" FROM "host_protocol_auth" WHERE "host_id" = ${host} AND "protocol" = 'rdp'`,
  );
  check("and moves once its key opens", moved?.username === "old-admin", moved);

  const after = await look();
  const old = after.columns.filter((key) =>
    /^(ssh_data\.(domain|(rdp|vnc|telnet)_(user|password|domain|auth_type|credential_id))|users\.totp_\w+)$/.test(
      key,
    ),
  );
  check("the old columns are gone", old.length === 0, old);
  // Settings and sessions change on a normal start.
  const lost = Object.entries(before.counts).filter(
    ([table, count]) =>
      !["sessions", "settings", "__drizzle_migrations"].includes(table) &&
      after.counts[table] !== count,
  );
  check(
    `${Object.keys(before.counts).length} tables kept their rows`,
    lost.length === 0,
    lost.map(([table, count]) => [table, count, after.counts[table]]),
  );

  const schema = await load(
    `src/backend/database/db/schema.${dialect === "postgres" ? "pg" : "mysql"}.ts`,
  );
  const missing = Object.values(schema)
    .filter((value) => is(value, Table))
    .flatMap((table) =>
      Object.values(getTableColumns(table))
        .map((column) => `${getTableName(table)}.${column.name}`)
        .filter((key) => !after.columns.includes(key)),
    );
  check("every schema column exists", missing.length === 0, missing);

  const [login] = await exec(
    `SELECT * FROM "ssh_credentials" WHERE "name" = 'prod-deploy-password'`,
  );
  const { DataCrypto } = await load("src/backend/crypto/data-crypto.ts");
  const opened = DataCrypto.decryptRecordForUser(
    "ssh_credentials",
    login,
    login.user_id,
  );
  check(
    "a saved login still opens",
    crypto
      .createHash("sha256")
      .update(String(opened?.password))
      .digest("hex") === DEPLOY_PASSWORD,
    "wrong password",
  );

  const again = await start().then(look, (error) => String(error));
  check(
    "a second start changes nothing",
    JSON.stringify(again) === JSON.stringify(after),
    again,
  );

  // Features make their tables when they start, after the core.
  const { manifest } = await load(
    "src/backend/features/saved-workspaces/manifest.ts",
  );
  const { startBuiltInFeature } = await load("src/backend/features/runtime.ts");
  const { disposePluginHandle } = await load("src/backend/plugins/ctx.ts");
  await exec(
    `INSERT INTO "plugins" ("id", "name", "version", "manifest_json") VALUES ('${manifest.id}', 'Saved Workspaces', '1.0.0', '{}')`,
  );
  const workspaces = () =>
    exec(
      `SELECT "id", "user_id", "name", "sync_id" FROM "p_saved_workspaces_workspaces" ORDER BY "id"`,
    );
  const [oldWorkspace] = await exec(
    `SELECT "user_id", "name", "sync_id" FROM "p_workspaces_workspaces" WHERE "kind" = 'manual'`,
  );
  const handle = await startBuiltInFeature(manifest);
  const copied = await workspaces();
  const [first] = copied;
  check(
    "the old plugin's workspace came over",
    copied.length === 1 &&
      Object.entries(oldWorkspace).every(
        ([key, value]) => first[key] === value,
      ),
    copied,
  );
  await disposePluginHandle(handle, manifest.id);
  await startBuiltInFeature(manifest);
  const twice = await workspaces();
  check(
    "and only once",
    JSON.stringify(twice) === JSON.stringify(copied),
    twice,
  );
}

console.log(
  `\n${mode} on ${dialect}: ${failures ? `${failures} check(s) failed` : "all checks passed"}`,
);
process.exit(failures ? 1 : 0);

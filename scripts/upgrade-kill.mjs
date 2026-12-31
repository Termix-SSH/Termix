/**
 * Kills an upgrade from 26.12.2 on Postgres, MySQL or MariaDB after a statement
 * that wrote something, starts again and compares the database with one that
 * was upgraded without a break. src/backend/tests/upgrade/killed-upgrade.test.ts
 * does the same for SQLite.
 *
 * Run through scripts/upgrade-check.sh. KILL_STEPS sets how many statements
 * are tried (16 by default, "all" for every one).
 *   tsx scripts/upgrade-kill.mjs <postgres|mysql> <url of the server> <dump>
 *
 * The dump is a file for MySQL and the name of a loaded database for Postgres.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import pg from "pg";

const USED_UP_IDS =
  /^(plugin_(permission_grants|migrations)|rbac_(known_permissions|applied_defaults))\.id\b/;

const FILE = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(FILE), "..");
const load = (file) => import(pathToFileURL(path.join(ROOT, file)).href);
const [dialect, base, dump] = process.argv.slice(2);

/** What starter.ts does with the database, without the rest of the server. */
async function start() {
  const killAt = Number(process.env.KILL_AT ?? 0);
  let writes = 0;
  const WRITE = /^\s*(create|alter|drop|insert|update|delete|rename|commit)\b/i;
  const done = (text) => {
    if (WRITE.test(text) && ++writes === killAt) {
      process.kill(process.pid, "SIGKILL");
    }
  };
  const client =
    dialect === "postgres"
      ? pg.Client.prototype
      : (await import("mysql2")).default.Connection.prototype;
  for (const name of dialect === "postgres"
    ? ["query"]
    : ["query", "execute"]) {
    const original = client[name];
    client[name] = function (...args) {
      const text = String(args[0]?.text ?? args[0]?.sql ?? args[0]);
      const at = args.findLastIndex((arg) => typeof arg === "function");
      if (at >= 0) {
        const callback = args[at];
        args[at] = function (error, ...rest) {
          if (!error) done(text);
          return callback.call(this, error, ...rest);
        };
        return original.apply(this, args);
      }
      const result = original.apply(this, args);
      if (result instanceof Promise) {
        result.then(
          () => done(text),
          () => {},
        );
      }
      return result;
    };
  }

  const { holdDataFolder } = await load(
    "src/backend/database/instance-lock.ts",
  );
  await holdDataFolder(process.env.DATA_DIR);
  const { initializeDatabase } = await load("src/backend/database/db/index.ts");
  await initializeDatabase();
  const { runCoreBootMigrations } = await load("src/backend/boot.ts");
  await runCoreBootMigrations();
  const { initializePlugins } = await load("src/backend/plugins/index.ts");
  const { getBuiltInFeature } = await load("src/backend/features/list.ts");
  const { migrationsFromSource } = await load(
    "src/backend/plugins/migrations.ts",
  );
  const { migrateFromSource } = await load("src/backend/plugins/data.ts");
  const { runPluginDataMoves } = await load(
    "src/backend/upgrade/plugin-data-moves.ts",
  );
  const { createPluginHandle } = await load("src/backend/plugins/ctx.ts");
  await initializePlugins({
    startFeature: async (manifest) => {
      const { migrations } = getBuiltInFeature(manifest.id);
      await migrateFromSource(
        manifest.id,
        migrationsFromSource(migrations?.[dialect] ?? []),
        { dialect },
      );
      await runPluginDataMoves(manifest.id);
      return createPluginHandle(manifest.id, { activate: () => undefined });
    },
  });
  const { runPluginDataMigrations } = await load(
    "src/backend/upgrade/boot-migrations.ts",
  );
  await runPluginDataMigrations();
  const { getDb } = await load("src/backend/database/db/connection.ts");
  const { sql } = await import("drizzle-orm");
  const failed = await getDb().execute(
    sql.raw("SELECT id, state, last_error FROM plugins WHERE state = 'error'"),
  );
  for (const row of failed.rows ?? failed[0]) console.error("FAILED", row);
  process.send(writes);
  process.exit((failed.rows ?? failed[0]).length > 0 ? 1 : 0);
}

const connect = async (name) => {
  if (dialect === "mysql") {
    const conn = await mysql.createConnection({
      uri: `${base}/${name}`,
      multipleStatements: true,
      allowPublicKeyRetrieval: true,
    });
    return {
      all: async (text) => (await conn.query(text.replace(/"/g, "`")))[0],
      raw: (text) => conn.query(text),
      end: () => conn.end(),
    };
  }
  const client = new pg.Client(`${base}/${name}`);
  await client.connect();
  return {
    all: async (text) => (await client.query(text)).rows,
    raw: (text) => client.query(text),
    end: () => client.end(),
  };
};

async function restore(admin, name) {
  await admin.raw(`DROP DATABASE IF EXISTS ${name}`);
  if (dialect === "postgres") {
    await admin.raw(`CREATE DATABASE ${name} TEMPLATE ${dump}`);
    return;
  }
  await admin.raw(`CREATE DATABASE ${name}`);
  const db = await connect(name);
  await db.raw(fs.readFileSync(dump, "utf8"));
  await db.end();
}

function child(name, dataDir, keys, killAt) {
  return new Promise((resolve, reject) => {
    let writes = 0;
    let output = "";
    const run = spawn(
      process.execPath,
      ["--import", "tsx", FILE, dialect, "start"],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          ...keys,
          DATABASE_DIALECT: dialect,
          DATABASE_URL: `${base}/${name}`,
          DATA_DIR: dataDir,
          KILL_AT: String(killAt),
          DRIZZLE_MIGRATIONS_DIR: path.join(ROOT, "drizzle"),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    run.stdout.on("data", (data) => (output += data));
    run.stderr.on("data", (data) => (output += data));
    run.on("message", (count) => (writes = count));
    run.on("exit", (code, signal) => {
      if (killAt > 0 ? signal === "SIGKILL" : code === 0) resolve(writes);
      else reject(new Error(`exit ${code ?? signal}\n${output.slice(-3000)}`));
    });
  });
}

async function look(name, contentOf) {
  const db = await connect(name);
  const schema = dialect === "postgres" ? "current_schema()" : "DATABASE()";
  const columns = await db.all(
    `SELECT table_name AS t, column_name AS c, data_type AS d, is_nullable AS n FROM information_schema.columns WHERE table_schema = ${schema}`,
  );
  const indexes = await db.all(
    dialect === "postgres"
      ? "SELECT indexdef AS i FROM pg_indexes WHERE schemaname = current_schema()"
      : "SELECT DISTINCT CONCAT(table_name, '.', index_name, '.', column_name) AS i FROM information_schema.statistics WHERE table_schema = DATABASE()",
  );
  const keys = await db.all(
    `SELECT table_name AS t, constraint_name AS k FROM information_schema.table_constraints WHERE table_schema = ${schema} AND constraint_type = 'FOREIGN KEY'`,
  );
  const rows = {};
  for (const table of new Set(columns.map(({ t }) => t))) {
    // Who holds the database, new for each server.
    if (table === "termix_instance_lock") continue;
    rows[table] = await db.all(`SELECT * FROM "${table}"`);
  }
  await db.end();
  return {
    schema: [
      ...columns.map(({ t, c, d, n }) => `${t}.${c} ${d} ${n}`),
      ...indexes.map(({ i }) => i),
      ...keys.map(({ t, k }) => `${t} ${k}`),
    ].sort(),
    rows: contentOf(rows),
  };
}

async function main() {
  const { contentOf, differences } = await load(
    "src/backend/tests/fixtures/compare-databases.ts",
  );
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "termix-upgrade-kill-"));
  const admin = await connect(dialect === "postgres" ? "postgres" : "");
  const random = () => crypto.randomBytes(32).toString("hex");
  const keys = {
    ENCRYPTION_KEY: JSON.parse(
      fs.readFileSync(
        path.join(ROOT, "src/backend/tests/fixtures/upgrade/keys.json"),
        "utf8",
      ),
    )[`26.12.2-${dialect}`],
    DATABASE_KEY: random(),
    JWT_SECRET: random(),
    VERSION: "27.1.0",
  };
  const upgrade = async (name, killAt) => {
    const dataDir = path.join(work, name);
    await restore(admin, name);
    if (killAt) await child(name, dataDir, keys, killAt);
    const writes = await child(name, dataDir, keys, 0);
    const result = await look(name, contentOf);
    await admin.raw(`DROP DATABASE ${name}`);
    return { ...result, writes };
  };

  const good = await upgrade("termix_kill_good");
  const twin = await upgrade("termix_kill_twin");
  const masked = new Set(differences(good.rows, twin.rows));
  // A write that was cut off still uses up its number.
  for (const key of Object.keys(good.rows)) {
    if (USED_UP_IDS.test(key)) masked.add(key);
  }
  const wanted =
    process.env.KILL_STEPS === "all"
      ? good.writes
      : Number(process.env.KILL_STEPS ?? 16);
  const every = Math.max(1, good.writes / wanted);
  const steps = [];
  for (let at = 1; at <= good.writes; at += every) steps.push(Math.floor(at));

  let failures = 0;
  const workers = Array.from({ length: 6 }, async (_, worker) => {
    for (let at = steps.shift(); at; at = steps.shift()) {
      const wrong = [];
      try {
        const after = await upgrade(`termix_kill_${worker}`, at);
        const missing = (a, b) => a.filter((line) => !b.includes(line));
        wrong.push(
          ...missing(good.schema, after.schema).map((line) => `no ${line}`),
          ...missing(after.schema, good.schema).map((line) => `extra ${line}`),
          ...differences(good.rows, after.rows, masked).map(
            (key) => `${key} is ${after.rows[key]}, not ${good.rows[key]}`,
          ),
        );
      } catch (error) {
        wrong.push(error.message);
      }
      if (wrong.length > 0) failures++;
      console.log(
        `  ${wrong.length ? "FAIL" : "ok  "}  killed after write ${at} of ${good.writes}${wrong.map((line) => `\n          ${line.slice(0, 1500)}`).join("")}`,
      );
    }
  });
  await Promise.all(workers);
  await admin.end();
  fs.rmSync(work, { recursive: true, force: true });
  console.log(
    `\nkill on ${dialect}: ${failures ? `${failures} step(s) failed` : "all steps passed"}`,
  );
  process.exit(failures ? 1 : 0);
}

await (base === "start" ? start() : main());

/**
 * Fills a 26.12.2 database with what a big install has after a few years. The
 * same seed gives the same rows, so nothing big is committed:
 *
 *   tsx scripts/big-database/fill.mjs sqlite <file>
 *   tsx scripts/big-database/fill.mjs postgres|mysql <url>
 *
 * The first user, "test", owns every host and gets the password in PASSWORD.
 * Prints the row count of each table it added to.
 */

import { pathToFileURL } from "node:url";
import bcrypt from "bcryptjs";
import {
  auditRowHash,
  parseChainPoint,
} from "../../src/backend/audit/audit-chain-hash.ts";
import { FieldCrypto } from "../../src/backend/crypto/field-crypto.ts";
import {
  UserKeyManager,
  userDekSettingsKey,
} from "../../src/backend/crypto/user-keys.ts";
import { migrations as recordingMigrations } from "../../src/backend/features/session-recording/migrations.ts";
import { checksum } from "../../src/backend/plugins/migrations.ts";
import keys from "../../src/backend/tests/fixtures/upgrade/keys.json" with { type: "json" };
import { openStore } from "./store.mjs";

export const PASSWORD = "budget-pass-123";
/** The host that has a full 90 days of numbers and the most recordings. */
export const CHART_HOST = "db-0001";

export const SIZES = {
  hosts: 5000,
  users: 50,
  shares: 5000,
  metricRows: 500_000,
  commandRows: 110_000,
  auditRows: 90_000,
  recordings: 5000,
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const METRIC_STEP = 5 * 60_000;

/** Same numbers on every run and machine. */
export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = seededRandom(27);
const pick = (list) => list[Math.floor(random() * list.length)];
const pad = (n, width = 4) => String(n).padStart(width, "0");
const sqlTime = (ms) =>
  new Date(ms).toISOString().slice(0, 19).replace("T", " ");

const ROLES = ["web", "db", "cache", "queue", "proxy", "build", "mail", "log"];
const PLACES = ["Amsterdam", "Chicago", "Frankfurt", "Osaka", "Sydney"];
const STAGES = ["Production", "Staging", "Development"];
const COMMANDS = [
  "sudo systemctl status nginx",
  "docker compose ps",
  "tail -n 200 /var/log/syslog",
  "df -h",
  "kubectl -n prod get pods -o wide",
  "journalctl -u postgresql --since '1 hour ago'",
];

/** Rows of a table made from one that is there, so no column is forgotten. */
function* copies(template, count, change) {
  for (let i = 0; i < count; i++) yield { ...template, ...change(i) };
}

/**
 * 90 days of going on and off every hour for one host, the most its online
 * history chart can hold. The table is new in 27.1, so this comes after.
 */
export async function fillOnline(db, now = Date.now()) {
  const [host] = await db.all(
    `SELECT id FROM ssh_data WHERE name = '${CHART_HOST}'`,
  );
  const table = "p_host_status_changes";
  const first = await db.nextId(table);
  await db.insert(
    table,
    (function* () {
      for (let i = 0; i < 90 * 24; i++) {
        yield {
          id: first + i,
          host_id: host.id,
          ts: sqlTime(now - (90 * 24 - i) * HOUR),
          state: i % 2 ? "offline" : "online",
          down_share: null,
        };
      }
    })(),
  );
}

export async function fill(dialect, target, now = Date.now()) {
  const db = await openStore(dialect, target);
  const manager = new UserKeyManager();
  const keyName = dialect === "sqlite" ? "26.12.2" : `26.12.2-${dialect}`;
  await manager.initialize(Buffer.from(keys[keyName], "hex"));
  const added = {};
  const add = async (table, rows) => {
    added[table] = (added[table] ?? 0) + (await db.insert(table, rows));
  };

  const [owner] = await db.all("SELECT * FROM users WHERE username = 'test'");
  const [member] = await db.all("SELECT * FROM users WHERE username = 'alice'");
  const [wrapped] = await db.all(
    `SELECT value FROM settings WHERE ${db.name("key")} = '${userDekSettingsKey(owner.id)}'`,
  );
  const ownerKey = manager.unwrap(owner.id, wrapped.value);
  const hash = bcrypt.hashSync(PASSWORD, 10);
  await db.run(
    `UPDATE users SET password_hash = '${hash}' WHERE id = '${owner.id}'`,
  );
  // Kept for longer than the 90 days filled in below, so nothing is pruned.
  await db.run(
    `UPDATE plugin_settings SET value = '90' WHERE plugin_id = 'host-metrics' AND ${db.name("key")} = 'historyRetentionDays'`,
  );

  // People, each with a key of their own.
  const people = Array.from({ length: SIZES.users }, (_, i) => ({
    id: `big-user-${pad(i + 1)}`,
    username: `person${pad(i + 1, 2)}`,
  }));
  await add(
    "users",
    copies(member, people.length, (i) => ({
      ...people[i],
      password_hash: hash,
      registered_at: sqlTime(now - (600 - i) * DAY),
    })),
  );
  await add(
    "settings",
    people.map(({ id }) => ({
      key: userDekSettingsKey(id),
      value: JSON.stringify(manager.wrap(id, Buffer.alloc(32, id))),
    })),
  );
  const [role] = await db.all(
    `SELECT * FROM user_roles WHERE user_id = '${member.id}'`,
  );
  const firstRole = await db.nextId("user_roles");
  await add(
    "user_roles",
    copies(role, people.length, (i) => ({
      id: firstRole + i,
      user_id: people[i].id,
    })),
  );

  // Hosts, in 120 folders, each with its own saved password.
  const [host] = await db.all(
    "SELECT * FROM ssh_data WHERE name = 'web-01.prod'",
  );
  const firstHost = await db.nextId("ssh_data");
  const hostName = (i) =>
    `${ROLES[(i + 1) % ROLES.length]}-${pad(Math.floor(i / ROLES.length) + 1)}`;
  const folderOf = (i) => {
    const role = ROLES[(i + 1) % ROLES.length];
    return `${PLACES[i % 5]}/${STAGES[i % 3]}/${role}`;
  };
  await add(
    "ssh_data",
    copies(host, SIZES.hosts, (i) => ({
      id: firstHost + i,
      name: hostName(i),
      // Addresses for documentation, so a check never reaches a real machine.
      ip: `198.51.100.${(i % 254) + 1}`,
      folder: folderOf(i),
      tags: [ROLES[(i + 1) % ROLES.length], PLACES[i % 5].toLowerCase()].join(),
      password: FieldCrypto.encryptField(
        `pass-${i}`,
        ownerKey,
        String(firstHost + i),
        "password",
      ),
      notes: i % 4 ? null : `Rack ${i % 40}, asset ${100_000 + i}`,
      jump_hosts: null,
      created_at: sqlTime(now - (900 - (i % 800)) * DAY),
      sync_id: `00000000-0000-4000-8000-${pad(i, 12)}`,
    })),
  );
  const folders = [
    ...new Set(Array.from({ length: SIZES.hosts }, (_, i) => folderOf(i))),
  ];
  const firstFolder = await db.nextId("ssh_folders");
  await add(
    "ssh_folders",
    folders.map((name, i) => ({
      id: firstFolder + i,
      user_id: owner.id,
      name,
      color: i % 3 ? null : "#3b82f6",
      created_at: sqlTime(now - 900 * DAY),
      updated_at: sqlTime(now - 900 * DAY),
      sync_id: `00000000-0000-4000-9000-${pad(i, 12)}`,
      local_only: db.bool(false),
    })),
  );

  const [share] = await db.all(
    "SELECT * FROM host_access WHERE user_id IS NOT NULL",
  );
  const firstShare = await db.nextId("host_access");
  await add(
    "host_access",
    copies(share, SIZES.shares, (i) => ({
      id: firstShare + i,
      host_id: firstHost + Math.floor(i / 2),
      user_id: people[(i * 7) % people.length].id,
      permission_level: pick(["view", "connect", "edit"]),
    })),
  );

  // Hosts with a full 90 days first, one number every 5 minutes.
  const perHost = Math.floor((90 * DAY) / METRIC_STEP) - 12;
  const firstMetric = await db.nextId("p_host_metrics_host_metrics_history");
  await add(
    "p_host_metrics_host_metrics_history",
    (function* () {
      for (let i = 0; i < SIZES.metricRows; i++) {
        const nth = i % perHost;
        const wave = Math.sin((nth / 288) * 2 * Math.PI);
        yield {
          id: firstMetric + i,
          host_id: firstHost + Math.floor(i / perHost),
          ts: new Date(now - (perHost - nth) * METRIC_STEP).toISOString(),
          cpu_percent: Math.round((35 + wave * 20 + random() * 15) * 10) / 10,
          mem_percent: Math.round((60 + wave * 8 + random() * 4) * 10) / 10,
          disk_percent: Math.round((40 + (nth / perHost) * 30) * 10) / 10,
          net_rx_bytes: Math.round(random() * 5e8),
          net_tx_bytes: Math.round(random() * 2e8),
          swap_percent: Math.round(random() * 100) / 10,
        };
      }
    })(),
  );

  const firstCommand = await db.nextId("p_ssh_terminal_command_history");
  await add(
    "p_ssh_terminal_command_history",
    (function* () {
      for (let i = 0; i < SIZES.commandRows; i++) {
        yield {
          id: firstCommand + i,
          user_id: i % 3 ? pick(people).id : owner.id,
          host_id: firstHost + Math.floor(random() * SIZES.hosts),
          command: `${pick(COMMANDS)} # ${i}`,
          executed_at: new Date(
            now - (SIZES.commandRows - i) * 9 * 60_000,
          ).toISOString(),
        };
      }
    })(),
  );

  // The audit log goes on from its last row, or the check would call it changed.
  const [head] = await db.all(
    `SELECT value FROM settings WHERE ${db.name("key")} = 'audit_chain_head'`,
  );
  const [entry] = await db.all(
    "SELECT * FROM audit_logs WHERE user_id IS NOT NULL ORDER BY id LIMIT 1",
  );
  let last = parseChainPoint(head.value);
  await add(
    "audit_logs",
    (function* () {
      for (let i = 0; i < SIZES.auditRows; i++) {
        const by = pick(people);
        const row = {
          ...entry,
          id: last.id + 1,
          user_id: by.id,
          username: by.username,
          action: pick(["ssh_connect", "ssh_disconnect", "login", "read_host"]),
          resource_type: "host",
          resource_id: String(firstHost + Math.floor(random() * SIZES.hosts)),
          resource_name: hostName(i % SIZES.hosts),
          details: JSON.stringify({ protocol: "ssh", seconds: i % 3600 }),
          timestamp: sqlTime(now - (SIZES.auditRows - i) * 60_000),
        };
        const hash = auditRowHash(last.hash, {
          username: row.username,
          action: row.action,
          resourceType: row.resource_type,
          resourceId: row.resource_id,
          resourceName: row.resource_name,
          details: row.details,
          ipAddress: row.ip_address,
          userAgent: row.user_agent,
          success: row.success,
          errorMessage: row.error_message,
          timestamp: row.timestamp,
        });
        yield { ...row, prev_hash: last.hash, hash };
        last = { id: row.id, hash, timestamp: row.timestamp };
      }
    })(),
  );
  await db.run(
    `UPDATE settings SET value = '${JSON.stringify(last)}' WHERE ${db.name("key")} = 'audit_chain_head'`,
  );

  // The recording plugin was not installed in every copy, so it is here.
  const RECORDINGS = "p_session_recording_session_recordings";
  const installed = await db.all(
    "SELECT migration_id FROM plugin_migrations WHERE plugin_id = 'session-recording'",
  );
  if (!installed.length) {
    const [plugin] = await db.all("SELECT * FROM plugins WHERE id = 'docker'");
    const manifest = JSON.parse(plugin.manifest_json);
    await add("plugins", [
      {
        ...plugin,
        id: "session-recording",
        name: "Session Recording",
        manifest_json: JSON.stringify({ ...manifest, id: "session-recording" }),
      },
    ]);
    const [first, second] = recordingMigrations[dialect];
    let id = await db.nextId("plugin_migrations");
    for (const migration of [first, second]) {
      await db.script(migration.sql);
      await add("plugin_migrations", [
        {
          id: id++,
          plugin_id: "session-recording",
          migration_id: migration.id,
          checksum: checksum(migration.sql),
          applied_at: sqlTime(now - 300 * DAY),
        },
      ]);
    }
  }
  const firstRecording = await db.nextId(RECORDINGS);
  await add(
    RECORDINGS,
    (function* () {
      for (let i = 0; i < SIZES.recordings; i++) {
        const started = now - (SIZES.recordings - i) * 7 * 60_000;
        const by = pick(people);
        yield {
          id: firstRecording + i,
          host_id: firstHost + (i % 3 ? Math.floor(random() * SIZES.hosts) : 0),
          user_id: by.id,
          username: by.username,
          started_at: new Date(started).toISOString(),
          ended_at: new Date(started + 300_000).toISOString(),
          duration: 300,
          commands: JSON.stringify(
            Array.from({ length: 12 }, () => pick(COMMANDS)),
          ),
          recording_path: `/app/data/session_logs/${by.id}/${i}.log`,
          protocol: "ssh",
          format: "text",
          terminated_by_owner: db.bool(false),
        };
      }
    })(),
  );

  await db.finish(Object.keys(added));
  return added;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [dialect, target] = process.argv.slice(2);
  if (!["sqlite", "postgres", "mysql"].includes(dialect) || !target) {
    console.error("usage: tsx fill.mjs <sqlite|postgres|mysql> <file or url>");
    process.exit(2);
  }
  console.log(JSON.stringify(await fill(dialect, target)));
}

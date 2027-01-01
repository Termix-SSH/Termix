/**
 * One Termix server per database. The data folder holds a file lock that goes
 * with the process, and Postgres and MySQL also hold a row this server keeps
 * fresh, for servers that do not share a data folder.
 *
 * A server that finds the lock taken waits a while, answering the health
 * checks, so a rolling update can stop the old one. Then it gives up.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { systemLogger } from "../logging/logger.js";
import { restartServer } from "../utils/restart.js";
import { openLockConnection, type LockConnection } from "./db/connect.js";
import type { DatabaseDialect } from "./db/dialect.js";
import { getErrorMessage } from "../utils/error-message.js";

const MULTIPLE_INSTANCES_ENV = "TERMIX_ALLOW_MULTIPLE_INSTANCES";
const LOCK_FILE = ".instance.lock";
const ID_FILE = ".instance-id";
const TABLE = "termix_instance_lock";
const BEAT_MS = 5000;
/** A row not refreshed for this long belongs to a server that is gone. */
export const STALE_MS = 20_000;

export interface WaitTimes {
  waitMs: number;
  /** How long /health/ready says yes, for a rolling update to move on. */
  readyMs: number;
  retryMs: number;
}

const TIMES: WaitTimes = { waitMs: 120_000, readyMs: 60_000, retryMs: 1000 };

export class InstanceLockedError extends Error {
  constructor(who: string, what: string) {
    super(
      `${who} is already using this ${what}. Termix runs as one server per database. ` +
        `Stop the other one first. To start anyway, set ${MULTIPLE_INSTANCES_ENV}=true.`,
    );
    this.name = "InstanceLockedError";
  }
}

export function multipleInstancesAllowed(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return env[MULTIPLE_INSTANCES_ENV]?.trim().toLowerCase() === "true";
}

/** Answers the health checks while this server waits for its turn. */
function startStandby(
  port: number,
  readyUntil: number,
  message: string,
): () => Promise<void> {
  const server = http.createServer((req, res) => {
    const route = (req.url ?? "").split("?")[0];
    const alive = route === "/health" || route === "/health/live";
    const ready = route === "/health/ready" && Date.now() < readyUntil;
    const status = alive || ready ? 200 : 503;
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Connection: "close",
    });
    res.end(
      JSON.stringify(status === 200 ? { status: "ok" } : { error: message }),
    );
  });
  // The server holding the lock may be on this machine and own the port.
  server.on("error", () => {});
  server.listen(port, "127.0.0.1");
  return () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
}

const standbyPort = () => Number(process.env.EMBEDDED_BACKEND_PORT) || 30001;

/** Takes a lock, waiting for whoever holds it to let go. */
export async function waitForLock(
  what: string,
  take: () => Promise<true | string>,
  times: WaitTimes = TIMES,
  port = standbyPort(),
): Promise<void> {
  let held = await take();
  if (held === true) return;
  const message = `${held} is using this ${what}. This server waits for it to stop.`;
  systemLogger.warn(message, { operation: "instance_wait" });
  const started = Date.now();
  const stop = startStandby(port, started + times.readyMs, message);
  try {
    while (Date.now() - started < times.waitMs) {
      await new Promise((resolve) => setTimeout(resolve, times.retryMs));
      held = await take();
      if (held === true) return;
    }
  } finally {
    await stop();
  }
  throw new InstanceLockedError(held as string, what);
}

/** Null when another process holds it. */
export function takeFolderLock(dataDir: string): (() => void) | null {
  const db = new Database(path.join(dataDir, LOCK_FILE), { timeout: 0 });
  try {
    db.exec("BEGIN EXCLUSIVE");
  } catch (error) {
    db.close();
    const code = (error as { code?: string }).code ?? "";
    if (code.startsWith("SQLITE_BUSY")) return null;
    // Some network folders can't lock at all, which must not stop the start.
    systemLogger.warn("The data folder can't be locked", {
      operation: "instance_folder_lock",
      error: getErrorMessage(error),
    });
    return () => {};
  }
  return () => db.close();
}

const instanceId = crypto.randomUUID();
let idFile = "";
/** The last server that held this data folder, so it is gone. */
let previousHolder = "";
let releaseFolder: (() => void) | null = null;

function makeDataFolder(dataDir: string): void {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    const why =
      code === "EEXIST" || code === "ENOTDIR"
        ? "there is a file with that name"
        : getErrorMessage(error);
    throw new Error(
      `Termix can't create its data folder ${path.resolve(dataDir)}: ${why}. Check DATA_DIR and who owns the folder above it.`,
      { cause: error },
    );
  }
}

/** Before anything reads or writes the data folder. */
export async function holdDataFolder(
  dataDir: string,
  times?: WaitTimes,
  port?: number,
): Promise<void> {
  if (multipleInstancesAllowed()) {
    systemLogger.warn(
      `${MULTIPLE_INSTANCES_ENV} is set: nothing stops a second server on this database`,
      { operation: "instance_override" },
    );
    return;
  }
  if (releaseFolder) return;
  makeDataFolder(dataDir);
  // A folder that can't be written has its own plain message later.
  try {
    fs.accessSync(dataDir, fs.constants.W_OK);
  } catch {
    return;
  }
  await waitForLock(
    "data folder",
    async () => {
      releaseFolder = takeFolderLock(dataDir);
      return releaseFolder ? true : "Another Termix server";
    },
    times,
    port,
  );
  idFile = path.join(dataDir, ID_FILE);
  try {
    previousHolder = fs.readFileSync(idFile, "utf8").trim();
  } catch {
    previousHolder = "";
  }
}

const NOW: Record<Exclude<DatabaseDialect, "sqlite">, string> = {
  postgres: "(extract(epoch from clock_timestamp()) * 1000)::bigint",
  mysql: "CAST(UNIX_TIMESTAMP(NOW(3)) * 1000 AS SIGNED)",
};

export interface RowLock {
  /** True when the row is now this server's, else who holds it. */
  take(): Promise<true | string>;
  /** False when another server holds the row now. */
  beat(): Promise<boolean>;
  release(): Promise<void>;
}

/** The lock row. Times come from the database, so server clocks don't matter. */
export async function rowLock(
  connection: LockConnection,
  dialect: Exclude<DatabaseDialect, "sqlite">,
  me: { id: string; previous: string; version: string },
): Promise<RowLock> {
  const now = NOW[dialect];
  const create = `CREATE TABLE IF NOT EXISTS ${TABLE} (id integer PRIMARY KEY, instance varchar(64) NOT NULL, host varchar(255) NOT NULL, version varchar(64) NOT NULL, beat bigint NOT NULL)`;
  // Two servers creating it at once can trip over each other in Postgres.
  await connection.query(create).catch(() => connection.query(create));
  const host = os.hostname().slice(0, 255);
  const insert =
    dialect === "postgres"
      ? `INSERT INTO ${TABLE} (id, instance, host, version, beat) VALUES (1, ?, ?, ?, ${now}) ON CONFLICT (id) DO NOTHING`
      : `INSERT IGNORE INTO ${TABLE} (id, instance, host, version, beat) VALUES (1, ?, ?, ?, ${now})`;

  return {
    async take() {
      const mine = [me.id, host, me.version];
      if ((await connection.query(insert, mine)).changed === 1) return true;
      const [row] = (
        await connection.query(
          `SELECT instance, host, version, beat, ${now} - beat AS age FROM ${TABLE} WHERE id = 1`,
        )
      ).rows;
      if (!row) return "Another Termix server";
      const holder = String(row.instance);
      const free =
        holder === "" ||
        holder === me.id ||
        holder === me.previous ||
        Number(row.age) > STALE_MS;
      if (free) {
        const taken = await connection.query(
          `UPDATE ${TABLE} SET instance = ?, host = ?, version = ?, beat = ${now} WHERE id = 1 AND instance = ? AND beat = ?`,
          [...mine, holder, row.beat],
        );
        if (taken.changed === 1) return true;
      }
      return `Another Termix server (host ${String(row.host)}, version ${String(row.version)})`;
    },
    async beat() {
      const result = await connection.query(
        `UPDATE ${TABLE} SET beat = ${now} WHERE id = 1 AND instance = ?`,
        [me.id],
      );
      return result.changed === 1;
    },
    async release() {
      await connection.query(
        `UPDATE ${TABLE} SET instance = '' WHERE id = 1 AND instance = ?`,
        [me.id],
      );
    },
  };
}

let held: {
  lock: RowLock;
  connection: LockConnection;
  timer: NodeJS.Timeout;
} | null = null;

/** Postgres and MySQL, before the first migration runs. */
export async function holdDatabase(
  dialect: Exclude<DatabaseDialect, "sqlite">,
): Promise<void> {
  if (held || multipleInstancesAllowed()) return;
  const connection = await openLockConnection(dialect);
  const lock = await rowLock(connection, dialect, {
    id: instanceId,
    previous: previousHolder,
    version: process.env.VERSION || "unknown",
  });
  await waitForLock("database", () => lock.take());
  // Saved only once the row is ours, so a start that fails before this, like
  // one with the database not up yet, still knows the id left in the row.
  if (idFile) fs.writeFileSync(idFile, instanceId, { mode: 0o600 });

  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    lock
      .beat()
      .then((mine) => {
        if (mine) return;
        clearInterval(timer);
        systemLogger.error(
          "Another Termix server took over this database, so this one restarts",
          undefined,
          { operation: "instance_lost" },
        );
        restartServer("instance lock lost");
      })
      // The database is away for a moment. The next beat tries again.
      .catch(() => {})
      .finally(() => {
        busy = false;
      });
  }, BEAT_MS);
  timer.unref();
  held = { lock, connection, timer };
}

/** At shutdown, so the next server starts at once. */
export async function releaseInstanceLock(): Promise<void> {
  const current = held;
  held = null;
  if (!current) return;
  clearInterval(current.timer);
  try {
    await current.lock.release();
    await current.connection.close();
  } catch (error) {
    systemLogger.warn("Could not release the instance lock", {
      operation: "instance_release",
      error: getErrorMessage(error),
    });
  }
}

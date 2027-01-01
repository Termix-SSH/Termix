import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { createRequire } from "node:module";
import Database from "better-sqlite3";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("../../logging/logger.js", () => ({
  systemLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  databaseLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import {
  InstanceLockedError,
  STALE_MS,
  holdDataFolder,
  multipleInstancesAllowed,
  rowLock,
  takeFolderLock,
  waitForLock,
} from "../../database/instance-lock.js";
import type { LockConnection } from "../../database/db/connect.js";

const FAST = { waitMs: 400, readyMs: 100, retryMs: 20 };
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-lock-"));
});
afterEach(() => {
  delete process.env.TERMIX_ALLOW_MULTIPLE_INSTANCES;
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Another server holding the folder, in a process of its own. */
async function otherServer() {
  const sqlite = createRequire(import.meta.url).resolve("better-sqlite3");
  const child = spawn(
    process.execPath,
    [
      "-e",
      `const db = new (require(process.argv[1]))(process.argv[2]);
       db.exec("BEGIN EXCLUSIVE");
       process.stdout.write("held");
       setInterval(() => {}, 1000);`,
      sqlite,
      path.join(dir, ".instance.lock"),
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  await new Promise((resolve) => child.stdout.once("data", resolve));
  return async () => {
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGKILL");
    await gone;
  };
}

describe("data folder lock", () => {
  it("is held by one and free again once let go", () => {
    const first = takeFolderLock(dir);
    expect(first).not.toBeNull();
    expect(takeFolderLock(dir)).toBeNull();
    first!();
    const second = takeFolderLock(dir);
    expect(second).not.toBeNull();
    second!();
  });

  it("refuses a second server and lets a restart after a crash in", async () => {
    const kill = await otherServer();
    await expect(holdDataFolder(dir, FAST, 0)).rejects.toThrow(
      /already using this data folder.*TERMIX_ALLOW_MULTIPLE_INSTANCES/,
    );
    await kill();
    const started = Date.now();
    await holdDataFolder(dir, FAST, 0);
    expect(Date.now() - started).toBeLessThan(FAST.retryMs * 5);
    expect(takeFolderLock(dir)).toBeNull();
  });

  /** A server with its own module state and a stand in database. */
  async function fresh(open: () => Promise<LockConnection>) {
    vi.resetModules();
    vi.doMock("../../database/db/connect.js", () => ({
      openLockConnection: open,
    }));
    return import("../../database/instance-lock.js");
  }

  it("keeps the last id until the database row is its own", async () => {
    const idFile = path.join(dir, ".instance-id");
    fs.writeFileSync(idFile, "last-server");
    const down = await fresh(async () => {
      throw new Error("connect ECONNREFUSED");
    });
    await down.holdDataFolder(dir, FAST, 0);
    await expect(down.holdDatabase("mysql")).rejects.toThrow("ECONNREFUSED");
    expect(fs.readFileSync(idFile, "utf8")).toBe("last-server");
  });

  it("saves its id once it has the database row", async () => {
    const up = await fresh(async () => ({
      query: async () => ({ rows: [], changed: 1 }),
      close: async () => {},
    }));
    await up.holdDataFolder(dir, FAST, 0);
    await up.holdDatabase("mysql");
    await up.releaseInstanceLock();
    expect(fs.readFileSync(path.join(dir, ".instance-id"), "utf8")).toMatch(
      /^[0-9a-f-]{36}$/,
    );
  });

  it("can be skipped in an emergency", () => {
    expect(multipleInstancesAllowed({})).toBe(false);
    expect(
      multipleInstancesAllowed({ TERMIX_ALLOW_MULTIPLE_INSTANCES: "TRUE" }),
    ).toBe(true);
  });
});

describe("waiting for a lock", () => {
  // Slow enough that a busy test run can't miss the ready window.
  const times = { waitMs: 3000, readyMs: 600, retryMs: 80 };
  let port = 0;
  beforeAll(async () => {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    port = (probe.address() as net.AddressInfo).port;
    await new Promise((resolve) => probe.close(resolve));
  });
  const get = async (route: string) =>
    (await fetch(`http://127.0.0.1:${port}${route}`)).status;

  it("answers the health checks, ready only at first, then gives up", async () => {
    const seen: number[][] = [];
    const look = async () => {
      seen.push([
        await get("/health"),
        await get("/health/ready"),
        await get("/users/me"),
      ]);
    };
    let tries = 0;
    const waiting = waitForLock(
      "database",
      async () => {
        tries++;
        if (tries === 2 || tries === 12) await look();
        return "Another Termix server (host a, version 1)";
      },
      times,
      port,
    );
    await expect(waiting).rejects.toBeInstanceOf(InstanceLockedError);
    expect(seen[0]).toEqual([200, 200, 503]);
    expect(seen[1]).toEqual([200, 503, 503]);
    await expect(get("/health")).rejects.toThrow();
  });

  it("goes on as soon as the lock is free", async () => {
    let tries = 0;
    await waitForLock(
      "database",
      async () => (++tries < 3 ? "Another Termix server" : true),
      FAST,
      port,
    );
    expect(tries).toBe(3);
  });
});

describe("database lock row", () => {
  let clock: number;
  let db: InstanceType<typeof Database>;
  let connection: LockConnection;

  beforeEach(() => {
    clock = 1_000_000;
    db = new Database(":memory:");
    // The MySQL statements, with its clock functions.
    db.function("NOW", (_precision: unknown) => clock);
    db.function("UNIX_TIMESTAMP", (value: unknown) => Number(value) / 1000);
    connection = {
      async query(sql, values = []) {
        const statement = db.prepare(
          sql.replace("INSERT IGNORE", "INSERT OR IGNORE"),
        );
        return statement.reader
          ? { rows: statement.all(...values) as never, changed: 0 }
          : { rows: [], changed: statement.run(...values).changes };
      },
      close: async () => {},
    };
  });
  afterEach(() => db.close());

  const server = (id: string, previous = "") =>
    rowLock(connection, "mysql", { id, previous, version: "27.1.0" });

  it("refuses a second server while the first is alive", async () => {
    const first = await server("a");
    const second = await server("b");
    expect(await first.take()).toBe(true);
    expect(await second.take()).toContain("version 27.1.0");
    clock += STALE_MS - 1;
    expect(await first.beat()).toBe(true);
    clock += STALE_MS - 1;
    expect(await second.take()).not.toBe(true);
  });

  it("takes over a server that stopped beating, which then notices", async () => {
    const first = await server("a");
    await first.take();
    clock += STALE_MS + 1;
    const second = await server("b");
    expect(await second.take()).toBe(true);
    expect(await first.beat()).toBe(false);
  });

  it("starts at once after a release or a crash on the same data folder", async () => {
    const first = await server("a");
    await first.take();
    const restarted = await server("b", "a");
    expect(await restarted.take()).toBe(true);
    await restarted.release();
    expect(await (await server("c")).take()).toBe(true);
  });
});

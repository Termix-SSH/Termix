/**
 * Before a newer Termix first opens an older database: which version used
 * it last, one SQLite copy kept for 30 days, and one line for Postgres and
 * MySQL.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock("../../logging/logger.js", () => ({ databaseLogger: log }));

const upgrade = await import("../../upgrade/before-upgrade.js");

let dir: string;

function probe(
  tables: string[],
  options: { columns?: string[]; saved?: string | null } = {},
  added: Record<string, string> = {},
): import("../../upgrade/before-upgrade.js").VersionProbe {
  return {
    hasTable: (name) => tables.includes(name),
    hasColumn: (table, column) =>
      (options.columns ?? []).includes(`${table}.${column}`),
    setting: () => options.saved ?? null,
    addSetting: (key, value) => void (added[key] = value),
  };
}

const v2612 = () => probe(["users", "sync_pending_host_settings"]);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "before-upgrade-"));
  log.info.mockClear();
  log.warn.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("lastRunVersion", () => {
  it("reads the saved version first", async () => {
    expect(
      await upgrade.lastRunVersion(
        probe(["users", "admin_holds"], { saved: "27.1.0" }),
      ),
    ).toBe("27.1.0");
  });

  it("tells older releases apart by their tables and columns", async () => {
    expect(await upgrade.lastRunVersion(v2612())).toBe("26.12");
    expect(
      await upgrade.lastRunVersion(
        probe(["users", "operation_runs", "admin_holds"]),
      ),
    ).toBe("26.11");
    expect(
      await upgrade.lastRunVersion(
        probe(["users", "shared_folder_auth_overrides"]),
      ),
    ).toBe("26.10.6 or 26.11.0");
    expect(await upgrade.lastRunVersion(probe(["users"]))).toBe("26.10");
  });

  it("is null for an empty database", async () => {
    expect(await upgrade.lastRunVersion(probe([]))).toBeNull();
  });
});

describe("isOlderVersion", () => {
  it("compares release lines and full versions", () => {
    expect(upgrade.isOlderVersion("26.12", "27.1.0")).toBe(true);
    expect(upgrade.isOlderVersion("26.10", "27.1.0")).toBe(true);
    expect(upgrade.isOlderVersion("27.1.0", "27.1.0")).toBe(false);
    expect(upgrade.isOlderVersion("27.1.0", "27.1.0-beta.2")).toBe(false);
    expect(upgrade.isOlderVersion("27.1.1", "27.1.0")).toBe(false);
    expect(upgrade.isOlderVersion("27.1.0", "27.2.0")).toBe(true);
  });

  it("never treats an unknown running version as newer", () => {
    expect(upgrade.isOlderVersion("26.12", "unknown")).toBe(false);
  });
});

describe("copyNameFor", () => {
  it("names the copy after the old version", () => {
    expect(upgrade.copyNameFor("/d/db.sqlite.encrypted", "26.12")).toBe(
      "db-26.12-backup.sqlite.encrypted",
    );
    expect(upgrade.copyNameFor("/d/db.sqlite", "26.10")).toBe(
      "db-26.10-backup.sqlite",
    );
    expect(upgrade.copyNameFor("/d/db.sqlite", "../x y")).toBe(
      "db-.._x_y-backup.sqlite",
    );
  });
});

describe("copyBeforeUpgrade", () => {
  function dbFiles() {
    const file = path.join(dir, "db.sqlite.encrypted");
    fs.writeFileSync(file, "database");
    fs.writeFileSync(`${file}.meta`, "meta");
    return file;
  }

  it("copies the file and its .meta once and says how to go back", async () => {
    const file = dbFiles();
    const first = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(first.status).toBe("copied");
    expect(
      fs.readFileSync(
        path.join(dir, "db-26.12-backup.sqlite.encrypted"),
        "utf8",
      ),
    ).toBe("database");
    expect(
      fs.readFileSync(
        path.join(dir, "db-26.12-backup.sqlite.encrypted.meta"),
        "utf8",
      ),
    ).toBe("meta");
    expect(String(log.info.mock.calls[0][0])).toContain(
      "leaves db.sqlite.encrypted as it was, so 26.12 can start on it again",
    );
    expect(String(log.info.mock.calls[0][0])).not.toContain(
      "put this file back",
    );
    expect(upgrade.upgradedFrom()).toBe("26.12");

    fs.writeFileSync(file, "changed");
    const second = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(second.status).toBe("kept");
    expect(
      fs.readFileSync(
        path.join(dir, "db-26.12-backup.sqlite.encrypted"),
        "utf8",
      ),
    ).toBe("database");
  });

  it("says to put a changed in place database back", async () => {
    const file = path.join(dir, "db.sqlite");
    fs.writeFileSync(file, "plain");
    const result = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(result.status).toBe("copied");
    expect(String(log.info.mock.calls.at(-1)?.[0])).toContain(
      "put this file back as db.sqlite.",
    );
  });

  it("copies nothing when this version or a newer one ran last", async () => {
    const file = dbFiles();
    for (const saved of ["27.1.0", "27.2.0"]) {
      expect(
        (
          await upgrade.copyBeforeUpgrade({
            dataDir: dir,
            file,
            probe: probe(["users"], { saved }),
            version: "27.1.0",
          })
        ).status,
      ).toBe("not-older");
    }
    expect(fs.readdirSync(dir).filter((n) => n.includes("backup"))).toEqual([]);
  });

  it("copies nothing for a file that is not there", async () => {
    expect(
      (
        await upgrade.copyBeforeUpgrade({
          dataDir: dir,
          file: path.join(dir, "db.sqlite"),
          probe: v2612(),
          version: "27.1.0",
        })
      ).status,
    ).toBe("not-older");
  });

  it("skips the copy and warns when the disk is too full", async () => {
    const file = dbFiles();
    vi.spyOn(fs, "statfsSync").mockReturnValue({
      bavail: 10,
      bsize: 4096,
    } as unknown as fs.StatsFs);
    const result = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(result.status).toBe("no-room");
    expect(String(log.warn.mock.calls[0][0])).toContain(
      "Not enough free space",
    );
  });

  it("retries a copy interrupted while saving its metadata", async () => {
    const file = dbFiles();
    const options = { dataDir: dir, file, probe: v2612(), version: "27.1.0" };
    const rename = fs.renameSync;
    const interrupted = vi
      .spyOn(fs, "renameSync")
      .mockImplementation((src, dst) => {
        if (String(dst).endsWith(".meta")) throw new Error("copy interrupted");
        rename(src, dst);
      });
    expect((await upgrade.copyBeforeUpgrade(options)).status).toBe("failed");
    interrupted.mockRestore();
    const result = await upgrade.copyBeforeUpgrade(options);
    expect(result.status).toBe("copied");
    expect(fs.readFileSync(result.file!, "utf8")).toBe("database");
    expect(fs.readFileSync(`${result.file}.meta`, "utf8")).toBe("meta");
  });

  it("logs a failed copy and lets the start go on", async () => {
    const file = dbFiles();
    vi.spyOn(fs, "copyFileSync").mockImplementation(() => {
      throw new Error("EIO");
    });
    const result = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(result.status).toBe("failed");
    expect(String(log.warn.mock.calls[0][0])).toContain("EIO");
  });

  it("leaves no half copy behind", async () => {
    const file = dbFiles();
    const copy = fs.copyFileSync;
    vi.spyOn(fs, "copyFileSync").mockImplementation((src, dst) => {
      copy(src, dst);
      throw new Error("ENOSPC");
    });
    const before = fs.readdirSync(dir).sort();
    const result = await upgrade.copyBeforeUpgrade({
      dataDir: dir,
      file,
      probe: v2612(),
      version: "27.1.0",
    });
    expect(result.status).toBe("failed");
    expect(fs.readdirSync(dir).sort()).toEqual(before);
  });
});

describe("removeOldCopies", () => {
  it("removes copies older than 30 days and nothing else", () => {
    const now = Date.now();
    const old = path.join(dir, "db-26.12-backup.sqlite.encrypted");
    const oldMeta = `${old}.meta`;
    const fresh = path.join(dir, "db-26.11-backup.sqlite");
    const other = path.join(dir, "db.sqlite.encrypted");
    for (const file of [old, oldMeta, fresh, other])
      fs.writeFileSync(file, "x");
    const past = new Date(now - 31 * 24 * 60 * 60 * 1000);
    for (const file of [old, oldMeta, other]) fs.utimesSync(file, past, past);

    expect(upgrade.removeOldCopies(dir, now).sort()).toEqual([
      "db-26.12-backup.sqlite.encrypted",
      "db-26.12-backup.sqlite.encrypted.meta",
    ]);
    expect(fs.readdirSync(dir).sort()).toEqual([
      "db-26.11-backup.sqlite",
      "db.sqlite.encrypted",
    ]);
  });

  it("does nothing for a missing folder", () => {
    expect(upgrade.removeOldCopies(path.join(dir, "missing"))).toEqual([]);
  });

  it("checks again once a day", () => {
    vi.useFakeTimers();
    try {
      upgrade.startCopyCleanup(dir);
      upgrade.startCopyCleanup(dir);
      const old = path.join(dir, "db-26.12-backup.sqlite");
      fs.writeFileSync(old, "x");
      const past = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
      fs.utimesSync(old, past, past);
      vi.advanceTimersByTime(24 * 60 * 60 * 1000);
      expect(fs.existsSync(old)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("noteRemoteUpgrade", () => {
  it("notes the old version, so a start that is cut off keeps it", async () => {
    const added: Record<string, string> = {};
    const old = probe(["users", "operation_runs"], {}, added);
    await upgrade.noteRemoteUpgrade("postgres", old, "27.1.0");
    expect(added).toEqual({ termix_last_version: "26.11" });

    const saved = probe(["users"], { saved: "26.12.2" }, added);
    await upgrade.noteRemoteUpgrade("postgres", saved, "27.1.0");
    expect(added).toEqual({ termix_last_version: "26.11" });
  });

  it("asks for a dump once with the right tool", async () => {
    const pg = await upgrade.noteRemoteUpgrade("postgres", v2612(), "27.1.0");
    expect(pg).toContain("pg_dump");
    expect(pg).toContain("Termix 26.12");
    const my = await upgrade.noteRemoteUpgrade("mysql", v2612(), "27.1.0");
    expect(my).toContain("mysqldump");
    expect(log.warn).toHaveBeenCalledTimes(2);
  });

  it("says nothing on a new or current database", async () => {
    expect(
      await upgrade.noteRemoteUpgrade("postgres", probe([]), "27.1.0"),
    ).toBeNull();
    expect(
      await upgrade.noteRemoteUpgrade(
        "postgres",
        probe(["users"], { saved: "27.1.0" }),
        "27.1.0",
      ),
    ).toBeNull();
  });
});

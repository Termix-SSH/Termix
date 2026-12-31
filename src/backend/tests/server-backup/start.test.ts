import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  assertRestored,
  noteRestore,
  putRestoredDataInPlace,
  undoRemoteRestore,
} from "../../server-backup/start.js";
import { failedRestore, markReady } from "../../server-backup/swap.js";
import { setRestoring } from "../../server-backup/restoring.js";

const audits = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => void audits.push(entry),
}));
const dropped = vi.hoisted(() => ({ tables: 0, ended: 0 }));
vi.mock("../../database/db/connect.js", () => ({
  connectRemoteDatabase: async () => ({
    $client: { end: async () => void dropped.ended++ },
  }),
}));
vi.mock("../../server-backup/remote-session.js", () => ({
  openRemoteSession: async () => ({ close: () => {} }),
}));
vi.mock("../../server-backup/write-database.js", () => ({
  dropTermixTables: async () => void dropped.tables++,
}));

let dir: string;
const at = (...parts: string[]) => path.join(dir, ...parts);
const note = {
  createdAt: "2026-12-01T10:00:00.000Z",
  version: "27.1.0",
  file: "termix.tmxbackup",
  users: 2,
  hosts: 9,
  by: "first run",
  ipAddress: "10.0.0.5",
};
function ready(remote = false) {
  fs.mkdirSync(at(".restore", "new"), { recursive: true });
  fs.writeFileSync(at(".restore", "new", ".env"), "new");
  fs.writeFileSync(at(".env"), "old");
  markReady(dir, { remote, keepOld: false, replaces: [".env"], note });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "termix-start-"));
  audits.length = 0;
  Object.assign(dropped, { tables: 0, ended: 0 });
});
afterEach(() => {
  setRestoring(false);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("starting after a restore", () => {
  it("puts the data in place and tells the audit log once", async () => {
    ready();
    putRestoredDataInPlace(dir);
    expect(fs.readFileSync(at(".env"), "utf8")).toBe("new");
    expect(() => assertRestored(dir, false)).not.toThrow();
    await noteRestore(dir);
    await noteRestore(dir);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      userId: null,
      username: "first run",
      action: "restore_server_backup",
      ipAddress: "10.0.0.5",
    });
    expect(JSON.parse(String(audits[0].details))).toEqual({
      createdAt: note.createdAt,
      version: "27.1.0",
      users: 2,
      hosts: 9,
    });
  });

  it("does not start a restored server without accounts", () => {
    expect(() => assertRestored(dir, true)).not.toThrow();
    ready();
    putRestoredDataInPlace(dir);
    expect(() => assertRestored(dir, true)).toThrow("no accounts");
  });

  it.each([false, true])(
    "comes back with the old data after three bad starts (remote: %s)",
    async (remote) => {
      ready(remote);
      for (let i = 0; i < 3; i++) putRestoredDataInPlace(dir);
      expect(fs.readFileSync(at(".env"), "utf8")).toBe("new");
      putRestoredDataInPlace(dir);
      expect(fs.readFileSync(at(".env"), "utf8")).toBe("old");
      await undoRemoteRestore(dir, remote ? "postgres" : "sqlite");
      expect(dropped).toEqual(
        remote ? { tables: 1, ended: 1 } : { tables: 0, ended: 0 },
      );
      expect(failedRestore(dir)).toEqual(note);
      await noteRestore(dir);
      expect(audits).toEqual([]);
    },
  );

  it("clears an upload nobody finished, and nothing of a waiting restore", () => {
    ready();
    fs.writeFileSync(at(".restore", "upload-1"), "");
    putRestoredDataInPlace(dir);
    expect(fs.existsSync(at(".restore", "state.json"))).toBe(true);

    fs.rmSync(at(".restore", "state.json"));
    fs.writeFileSync(at(".restore", "failed.json"), JSON.stringify(note));
    putRestoredDataInPlace(dir);
    expect(fs.readdirSync(at(".restore"))).toEqual(["failed.json"]);
  });
});

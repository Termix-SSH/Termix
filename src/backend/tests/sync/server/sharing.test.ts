import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  db: null as unknown,
  global: 0,
  users: [] as string[],
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentRepositoryContext: () => ({ drizzle: state.db }),
}));
vi.mock("../../../sync/server/feed.js", () => ({
  markChanged: () => {
    state.global++;
  },
  markUserChanged: (userId: string) => {
    state.users.push(userId);
  },
}));

const { forgetSharing, markWrittenBy, sharesWithOthers } =
  await import("../../../sync/server/sharing.js");

let sqlite: Database.Database;

beforeEach(() => {
  sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE ssh_data (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE ssh_credentials (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE user_roles (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, role_id INTEGER NOT NULL);
    CREATE TABLE host_access (id INTEGER PRIMARY KEY, host_id INTEGER NOT NULL,
      user_id TEXT, role_id INTEGER, granted_by TEXT NOT NULL);
    CREATE TABLE credential_access (id INTEGER PRIMARY KEY, credential_id INTEGER NOT NULL,
      user_id TEXT, role_id INTEGER, granted_by TEXT NOT NULL);
    CREATE TABLE folder_access (id INTEGER PRIMARY KEY, owner_user_id TEXT NOT NULL,
      folder TEXT NOT NULL, user_id TEXT, role_id INTEGER);
  `);
  state.db = drizzle(sqlite);
  state.global = 0;
  state.users = [];
  forgetSharing();
});

describe("sharesWithOthers", () => {
  it("is false for a user with no shares", async () => {
    sqlite.exec(`INSERT INTO ssh_data VALUES (1, 'solo')`);
    expect(await sharesWithOthers("solo")).toBe(false);
  });

  it("is true for the owner of a shared host", async () => {
    sqlite.exec(`INSERT INTO ssh_data VALUES (1, 'owner');
      INSERT INTO host_access VALUES (1, 1, 'friend', NULL, 'admin')`);
    expect(await sharesWithOthers("owner")).toBe(true);
    expect(await sharesWithOthers("friend")).toBe(true);
  });

  it("is true for a user who gets a host through a role", async () => {
    sqlite.exec(`INSERT INTO user_roles VALUES (1, 'member', 5);
      INSERT INTO host_access VALUES (1, 1, NULL, 5, 'admin')`);
    expect(await sharesWithOthers("member")).toBe(true);
  });

  it("is true for shared credentials and folders", async () => {
    sqlite.exec(`INSERT INTO ssh_credentials VALUES (3, 'keyowner');
      INSERT INTO credential_access VALUES (1, 3, 'other', NULL, 'keyowner');
      INSERT INTO folder_access VALUES (1, 'folderowner', 'Prod', 'other', NULL)`);
    expect(await sharesWithOthers("keyowner")).toBe(true);
    expect(await sharesWithOthers("folderowner")).toBe(true);
  });
});

describe("markWrittenBy", () => {
  it("wakes only the writer when they share nothing", async () => {
    await markWrittenBy("solo");
    expect(state.users).toEqual(["solo"]);
    expect(state.global).toBe(0);
  });

  it("wakes every listener when an owner edits a shared host", async () => {
    sqlite.exec(`INSERT INTO ssh_data VALUES (1, 'owner');
      INSERT INTO host_access VALUES (1, 1, 'friend', NULL, 'owner')`);
    await markWrittenBy("owner");
    expect(state.global).toBe(1);
    expect(state.users).toEqual([]);
  });

  it("wakes everyone when the share lookup fails", async () => {
    sqlite.close();
    await markWrittenBy("anyone");
    expect(state.global).toBe(1);
  });
});

/** A share ends with the one it was passed on from, however they are linked. */
import type Database from "better-sqlite3";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";
import {
  pruneCredentialGrants,
  pruneHostGrants,
} from "../../rbac/share-access.js";

let sqlite: Database.Database;
let close: () => Promise<void>;

beforeAll(async () => {
  ({ sqlite, close } = await openRealDatabase());
  addUsers(sqlite, "owner", "alice", "bob", "carol", "dave");
  sqlite.exec(`
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
    VALUES (1, 'owner', 'web', '10.0.0.1', 22, 'root', 'password');
    INSERT INTO ssh_credentials (id, user_id, name, auth_type)
    VALUES (1, 'owner', 'key', 'password');
  `);
});
afterAll(() => close());

const TABLES = {
  host_access: { target: "host_id", prune: pruneHostGrants },
  credential_access: { target: "credential_id", prune: pruneCredentialGrants },
};

for (const [table, { target, prune }] of Object.entries(TABLES)) {
  const share = (to: string, by: string, level = "manage") =>
    sqlite
      .prepare(
        `INSERT INTO ${table} (${target}, user_id, granted_by, permission_level) VALUES (1, ?, ?, ?)`,
      )
      .run(to, by, level);
  const left = () =>
    sqlite
      .prepare(`SELECT user_id FROM ${table} ORDER BY user_id`)
      .pluck()
      .all();
  beforeEach(() => void sqlite.exec(`DELETE FROM ${table}`));

  it(`${table}: two people can't keep each other's share alive`, async () => {
    share("alice", "bob");
    share("bob", "alice");
    share("carol", "bob");
    share("dave", "owner");
    expect(await prune(1)).toBe(3);
    expect(left()).toEqual(["dave"]);
  });

  it(`${table}: nobody keeps a share they gave themselves`, async () => {
    share("alice", "alice");
    expect(await prune(1)).toBe(1);
  });

  it(`${table}: a chain that starts at the owner stays`, async () => {
    share("alice", "owner");
    share("bob", "alice");
    share("carol", "bob");
    expect(await prune(1)).toBe(0);
    expect(left()).toEqual(["alice", "bob", "carol"]);
  });
}

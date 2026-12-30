import type Database from "better-sqlite3";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

type HostList = () => Promise<Array<Record<string, unknown>>>;

let world: World;
let listOwn: HostList;
let listShared: HostList;

/** How many statements a call runs, and what it gave. */
async function counted(list: HostList) {
  const sqlite = world.sqlite as Database.Database & {
    prepare: (sql: string) => Database.Statement;
  };
  const prepare = sqlite.prepare;
  let queries = 0;
  sqlite.prepare = function (this: Database.Database, sql: string) {
    queries++;
    return prepare.call(this, sql);
  } as typeof prepare;
  try {
    return { hosts: (await list()).length, queries };
  } finally {
    sqlite.prepare = prepare;
  }
}

/** Hosts with a login of their own each, shared with someone, some over RDP. */
function addHosts(count: number): void {
  const login = world.sqlite.prepare(
    "INSERT INTO ssh_credentials (user_id, name, auth_type, username) VALUES (?, 'login', 'password', 'root')",
  );
  const host = world.sqlite.prepare(
    `INSERT INTO ssh_data (user_id, name, ip, port, username, auth_type, credential_id, folder, tags, share_ssh_auth)
     VALUES (?, ?, '10.0.0.1', 22, 'root', 'credential', ?, 'Prod / Web', 'a,b', 1)`,
  );
  const share = world.sqlite.prepare(
    "INSERT INTO host_access (host_id, user_id, granted_by, permission_level) VALUES (?, ?, ?, 'edit')",
  );
  const protocol = world.sqlite.prepare(
    "INSERT INTO host_protocol_auth (host_id, user_id, protocol, auth_type, credential_id) VALUES (?, ?, 'rdp', 'credential', ?)",
  );
  world.sqlite.transaction(() => {
    for (let i = 0; i < count; i++) {
      const credentialId = login.run(TEST_USER).lastInsertRowid;
      const { lastInsertRowid: id } = host.run(
        TEST_USER,
        `box-${i}`,
        credentialId,
      );
      share.run(id, ALICE, TEST_USER);
      protocol.run(id, TEST_USER, credentialId);
    }
  })();
}

beforeAll(async () => {
  world = await openWorld();
  const { listHostsForUser } = await import("../../hosts/host-reads.js");
  listOwn = () => listHostsForUser(TEST_USER);
  listShared = () => listHostsForUser(ALICE);
  world.sqlite.exec("DELETE FROM host_access");
}, 60_000);

afterAll(() => world?.close());

it("lists 5,000 hosts with as many queries as a few", async () => {
  addHosts(10);
  // The first call also fills caches.
  await listOwn();
  const few = await counted(listOwn);
  addHosts(4990);
  const many = await counted(listOwn);
  expect(many.hosts).toBeGreaterThanOrEqual(5000);
  expect(many.queries).toBe(few.queries);
  expect(many.queries).toBeLessThan(20);
}, 60_000);

it("does the same for 5,000 shared hosts whose owner is signed out", async () => {
  const { DataCrypto } = await import("../../crypto/data-crypto.js");
  const real = DataCrypto.getUserDataKey.bind(DataCrypto);
  DataCrypto.getUserDataKey = (id) => (id === TEST_USER ? null : real(id));
  try {
    const { hosts, queries } = await counted(listShared);
    expect(hosts).toBeGreaterThanOrEqual(5000);
    expect(queries).toBeLessThan(25);
  } finally {
    DataCrypto.getUserDataKey = real;
  }
}, 60_000);

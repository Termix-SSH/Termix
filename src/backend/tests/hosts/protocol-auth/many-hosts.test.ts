import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  repository: null as unknown,
}));

vi.mock("../../../database/db/connection.js", () => ({
  getDb: () => null,
  getSqlite: () => null,
}));
vi.mock("../../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => Buffer.alloc(32) },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostProtocolAuthRepository: () => state.repository,
}));

const { HostProtocolAuthRepository } =
  await import("../../../database/repositories/host-protocol-auth-repository.js");
const { TestSqliteDatabase } =
  await import("../../database/repositories/test-support.js");
const { listProtocolLogins, listProtocolLoginsForHosts } =
  await import("../../../hosts/protocol-auth/protocol-auth.js");

let db: InstanceType<typeof TestSqliteDatabase>;

beforeEach(async () => {
  db = new TestSqliteDatabase("sqlite");
  state.repository = new HostProtocolAuthRepository(await db.connect());
  await db.exec(`
    INSERT INTO users (id, username, password_hash) VALUES ('u1', 'u1', '');
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type) VALUES
      (1, 'u1', 'one', '10.0.0.1', 22, 'root', 'password'),
      (2, 'u1', 'two', '10.0.0.2', 22, 'root', 'password'),
      (3, 'u1', 'three', '10.0.0.3', 22, 'root', 'password');
    INSERT INTO host_protocol_auth (user_id, host_id, protocol, auth_type, username) VALUES
      ('u1', 1, 'rdp', 'direct', 'anna'),
      ('u1', 1, 'vnc', 'direct', 'viewer'),
      ('u1', 2, 'rdp', 'direct', 'ben');
  `);
});

afterEach(() => db.close());

it("reads the logins of many hosts like one at a time", async () => {
  const logins = await listProtocolLoginsForHosts([1, 2, 3], "u1");

  expect([...logins.keys()].sort()).toEqual([1, 2]);
  for (const id of [1, 2]) {
    expect(logins.get(id)).toEqual(await listProtocolLogins(id, "u1"));
  }
  expect(logins.get(1)!.map((login) => login.username)).toEqual([
    "anna",
    "viewer",
  ]);
});

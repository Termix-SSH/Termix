/** The careful column on each engine. The dialects job runs Postgres and MySQL. */
import { afterEach, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { HostDefaultsRepository } from "../../../database/repositories/host-defaults-repository.js";

let adapter: TestSqliteDatabase | null = null;
afterEach(async () => {
  await adapter?.close();
  adapter = null;
});

it("starts off for hosts that were there before, and keeps true and false", async () => {
  adapter = new TestSqliteDatabase();
  const repository = new HostDefaultsRepository(await adapter.connect());
  await adapter.exec(`
    INSERT INTO users (id, username, password_hash) VALUES ('user-1', 'alice', 'hash');
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
    VALUES (1, 'user-1', 'prod', '10.0.0.1', 22, 'root', 'password');
  `);
  const careful = async () =>
    (await repository.listHosts({ all: true }))[0].careful;
  expect(await careful()).toBe(false);
  await repository.updateHosts([{ id: 1, values: { careful: true } }]);
  expect(await careful()).toBe(true);
  await repository.updateHosts([{ id: 1, values: { careful: false } }]);
  expect(await careful()).toBe(false);
});

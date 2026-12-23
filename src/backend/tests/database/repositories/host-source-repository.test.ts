import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { TestSqliteDatabase } from "./test-support.js";

const keys: Record<string, Buffer> = {
  "user-1": randomBytes(32),
  "user-2": randomBytes(32),
};
vi.mock("../../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      getUserDEK: (id: string) => keys[id],
      tryGetUserDEK: (id: string) => keys[id] ?? null,
    }),
  },
}));

const { DataCrypto } = await import("../../../crypto/data-crypto.js");
const { HostSourceRepository } =
  await import("../../../database/repositories/host-source-repository.js");
DataCrypto.initialize();

const base = {
  type: "fake",
  name: "Lab",
  config: "{}",
  authType: "none",
  placement: "folder" as const,
  keepInSync: true,
  intervalMinutes: 60,
  onGone: "keep" as const,
};

describe("HostSourceRepository", () => {
  let adapter: TestSqliteDatabase;
  let store: InstanceType<typeof HostSourceRepository>;
  const onWrite = vi.fn();

  beforeEach(async () => {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
      INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type)
      VALUES (1, 'user-1', 'one', '10.0.0.1', 22, 'root', 'password');
    `);
    store = new HostSourceRepository(context, onWrite);
    onWrite.mockClear();
  });
  afterEach(() => adapter.close());

  it("seals the secrets with the row and only opens them for that row", async () => {
    const source = await store.create({
      ...base,
      userId: "user-1",
      secrets: JSON.stringify({ token: "s3cret" }),
    });
    expect(source.secrets).not.toContain("s3cret");
    expect(store.openSecrets(source)).toEqual({ token: "s3cret" });
    expect(() => store.openSecrets({ ...source, id: source.id + 1 })).toThrow();
    const other = await store.create({ ...base, userId: "user-1" });
    expect(store.openSecrets(other)).toEqual({});
    expect(onWrite).toHaveBeenCalled();
  });

  it("removes a row whose secret could not be sealed", async () => {
    const saved = keys["user-1"];
    keys["user-1"] = undefined as never;
    await expect(
      store.create({ ...base, userId: "user-1", secrets: "{}" }),
    ).rejects.toThrow();
    keys["user-1"] = saved;
    expect(await store.listByUser("user-1")).toEqual([]);
  });

  it("changes, finds and deletes only the user's own", async () => {
    const mine = await store.create({ ...base, userId: "user-1" });
    expect(await store.findForUser("user-2", mine.id)).toBeNull();
    expect(await store.update("user-2", mine.id, { name: "x" })).toBeNull();
    expect(await store.delete("user-2", mine.id)).toBe(false);
    const changed = await store.update("user-1", mine.id, {
      name: "New",
      secrets: JSON.stringify({ token: "t" }),
    });
    expect(changed?.name).toBe("New");
    expect(store.openSecrets(changed!)).toEqual({ token: "t" });
    expect(await store.delete("user-1", mine.id)).toBe(true);
  });

  it("schedules only synced sources of accounts that are on", async () => {
    await store.create({ ...base, userId: "user-1" });
    await store.create({ ...base, userId: "user-1", keepInSync: false });
    await store.create({ ...base, userId: "user-2" });
    expect(await store.listScheduled()).toHaveLength(2);
    await adapter.run(
      sql`UPDATE users SET disabled_at = '2026-01-01' WHERE id = 'user-2'`,
    );
    expect(await store.listScheduled()).toHaveLength(1);
    await store.deleteByUserId("user-1");
    expect(await store.listScheduled()).toHaveLength(0);
  });

  it("keeps one link per machine, and the row when its host is deleted", async () => {
    const source = await store.create({ ...base, userId: "user-1" });
    const other = await store.create({ ...base, userId: "user-1" });
    await store.saveLink(source.id, "a", { hostId: 1, written: "{}" });
    await store.saveLink(source.id, "a", { goneAt: "now" });
    expect(await store.listLinks([source.id])).toEqual([
      expect.objectContaining({ machineId: "a", hostId: 1, goneAt: "now" }),
    ]);
    expect(await store.listLinks([])).toEqual([]);
    expect(await store.findLinkOfHost("user-1", 1)).toMatchObject({
      source: { id: source.id },
      link: { machineId: "a" },
    });
    expect(await store.findLinkOfHost("user-2", 1)).toBeNull();
    expect(await store.listOtherLinks(other)).toHaveLength(1);
    expect(await store.listOtherLinks(source)).toEqual([]);

    await adapter.run(sql`DELETE FROM ssh_data WHERE id = 1`);
    const [link] = await store.listLinks([source.id]);
    expect(link.hostId).toBeNull();
    await store.deleteLink(link.id);
    expect(await store.listLinks([source.id])).toEqual([]);
  });

  it("drops its links with the source and its rows with the user", async () => {
    const source = await store.create({ ...base, userId: "user-1" });
    await store.saveLink(source.id, "a", { hostId: 1 });
    await adapter.run(sql`DELETE FROM users WHERE id = 'user-1'`);
    expect(await store.listLinks([source.id])).toEqual([]);
    expect(await store.listByUser("user-1")).toEqual([]);
  });
});

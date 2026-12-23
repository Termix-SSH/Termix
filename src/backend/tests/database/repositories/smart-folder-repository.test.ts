import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { SmartFolderRepository } from "../../../database/repositories/smart-folder-repository.js";
import { HostUsageRepository } from "../../../database/repositories/host-usage-repository.js";

describe("smart folder and host usage storage", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    await adapter?.close();
    adapter = null;
  });

  async function connect() {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash) VALUES
        ('user-1', 'a', 'h'),
        ('user-2', 'b', 'h');
      INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type)
        VALUES (1, 'user-1', '10.0.0.1', 22, 'root', 'password');
    `);
    return {
      folders: new SmartFolderRepository(context),
      usage: new HostUsageRepository(context),
    };
  }

  it("keeps each user's folders apart", async () => {
    const { folders } = await connect();
    const mine = await folders.create("user-1", { name: "Prod", rules: "{}" });
    expect(mine.syncId).toBeTruthy();

    expect(await folders.listByUserId("user-2")).toEqual([]);
    expect(
      await folders.update("user-2", mine.id, { name: "x", rules: "{}" }),
    ).toBeNull();
    expect(await folders.delete("user-2", mine.id)).toBe(false);

    const changed = await folders.update("user-1", mine.id, {
      name: "Production",
      rules: "{}",
    });
    expect(changed?.name).toBe("Production");
    expect(await folders.delete("user-1", mine.id)).toBe(true);
    expect(await folders.listByUserId("user-1")).toEqual([]);
  });

  it("records last use and OS in one row per host", async () => {
    const { usage } = await connect();
    await usage.record("user-1", 1, { os: "Debian" });
    await usage.record("user-1", 1, { lastUsedAt: "2026-01-02T00:00:00Z" });
    expect(await usage.listByUserId("user-1")).toEqual([
      { hostId: 1, os: "Debian", lastUsedAt: "2026-01-02T00:00:00Z" },
    ]);
    expect(await usage.listByUserId("user-2")).toEqual([]);
  });
});

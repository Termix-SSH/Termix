import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "../database/repositories/test-support.js";
import { OpenTabRepository } from "../../database/repositories/open-tab-repository.js";

describe("GHSA-7p99-2m62-9mww", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    await adapter?.close();
    adapter = null;
  });

  it("changes only the fields a tab update may set", async () => {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
    `);
    const repo = new OpenTabRepository(context);
    await repo.upsertForUser("user-1", {
      id: "tab",
      tabType: "terminal",
      label: "Mine",
      tabOrder: 0,
    });

    const updated = await repo.updateForUser("user-1", "tab", {
      userId: "user-2",
      id: "user-2/tab",
      tabType: "settings",
      label: "Renamed",
    } as never);
    expect(updated).toBe(true);

    const since = "2000-01-01T00:00:00.000Z";
    expect(await repo.listRecentForUser("user-2", since)).toEqual([]);
    expect(await repo.listRecentForUser("user-1", since)).toMatchObject([
      { id: "tab", userId: "user-1", tabType: "terminal", label: "Renamed" },
    ]);
  });
});

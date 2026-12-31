import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { OpenTabRepository } from "../../../database/repositories/open-tab-repository.js";

describe("OpenTabRepository", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    if (adapter) {
      await adapter.close();
      adapter = null;
    }
  });

  async function createRepository(): Promise<OpenTabRepository> {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
      INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type) VALUES
        (1, 'user-1', 'host-1', '10.0.0.1', 22, 'root', 'password'),
        (2, 'user-1', 'host-2', '10.0.0.2', 22, 'root', 'password');
    `);

    return new OpenTabRepository(context);
  }

  it("lists recent tabs ordered by tab order", async () => {
    const repo = await createRepository();

    await repo.upsertForUser(
      "user-1",
      {
        id: "tab-old",
        tabType: "terminal",
        label: "Old",
        tabOrder: 1,
      },
      "2026-06-27T00:00:00.000Z",
    );
    await repo.upsertForUser(
      "user-1",
      {
        id: "tab-new",
        tabType: "stats",
        label: "New",
        tabOrder: 0,
      },
      "2026-06-27T01:00:00.000Z",
    );
    await repo.upsertForUser(
      "user-2",
      {
        id: "other",
        tabType: "terminal",
        label: "Other",
        tabOrder: 0,
      },
      "2026-06-27T02:00:00.000Z",
    );

    expect(
      (await repo.listRecentForUser("user-1", "2026-06-27T00:30:00.000Z")).map(
        (tab) => tab.id,
      ),
    ).toEqual(["tab-new"]);
  });

  it("upserts tabs and preserves backend session when omitted", async () => {
    const repo = await createRepository();

    await repo.upsertForUser("user-1", {
      id: "tab-1",
      tabType: "terminal",
      hostId: 1,
      label: "Server",
      tabOrder: 0,
      backendSessionId: "session-1",
    });
    await repo.upsertForUser("user-1", {
      id: "tab-1",
      tabType: "terminal",
      hostId: 2,
      label: "Server renamed",
      tabOrder: 1,
    });

    expect(
      (await repo.listRecentForUser("user-1", "2000-01-01T00:00:00.000Z"))[0],
    ).toMatchObject({
      id: "tab-1",
      hostId: 2,
      label: "Server renamed",
      tabOrder: 1,
      backendSessionId: "session-1",
    });
  });

  it("keeps one-of-a-kind tabs apart when two users open the same tab id", async () => {
    const repo = await createRepository();
    const notes = {
      id: "notes",
      tabType: "notes",
      label: "Notes",
      tabOrder: 0,
    };

    await repo.upsertForUser("user-1", notes, "2026-06-27T01:00:00.000Z");
    await repo.upsertForUser(
      "user-2",
      { ...notes, label: "Bob notes" },
      "2026-06-27T01:00:00.000Z",
    );
    await repo.replaceForUser("user-2", [{ ...notes, tabOrder: 2 }]);
    expect(await repo.updateForUser("user-2", "notes", { tabOrder: 3 })).toBe(
      true,
    );

    const mine = await repo.listRecentForUser("user-1", "2026-01-01");
    const theirs = await repo.listRecentForUser("user-2", "2026-01-01");
    expect(mine.map((t) => [t.id, t.label, t.tabOrder])).toEqual([
      ["notes", "Notes", 0],
    ]);
    expect(theirs.map((t) => [t.id, t.label, t.tabOrder])).toEqual([
      ["notes", "Notes", 3],
    ]);

    expect(await repo.deleteForUser("user-2", "notes")).toBe(1);
    expect(await repo.listRecentForUser("user-1", "2026-01-01")).toHaveLength(
      1,
    );
  });

  it("still finds rows saved before ids were scoped per user", async () => {
    const repo = await createRepository();
    await adapter!.exec(`
      INSERT INTO user_open_tabs (id, user_id, tab_type, label, tab_order, updated_at)
      VALUES ('legacy-tab', 'user-1', 'notes', 'Old', 0, '2026-06-27T01:00:00.000Z');
    `);

    await repo.upsertForUser("user-1", {
      id: "legacy-tab",
      tabType: "notes",
      label: "Renamed",
      tabOrder: 1,
    });
    const tabs = await repo.listRecentForUser("user-1", "2026-01-01");
    expect(tabs.map((t) => [t.id, t.label])).toEqual([
      ["legacy-tab", "Renamed"],
    ]);
    expect(await repo.deleteForUser("user-1", "legacy-tab")).toBe(1);
  });

  it("replaces, updates, and deletes tabs for a user", async () => {
    const repo = await createRepository();

    await repo.replaceForUser("user-1", [
      { id: "tab-1", tabType: "terminal", label: "One", tabOrder: 1 },
      { id: "tab-2", tabType: "settings", label: "Two", tabOrder: 0 },
    ]);
    expect(
      (await repo.listRecentForUser("user-1", "2000-01-01T00:00:00.000Z")).map(
        (tab) => tab.id,
      ),
    ).toEqual(["tab-2", "tab-1"]);

    expect(
      await repo.updateForUser("user-1", "missing", { label: "Missing" }),
    ).toBe(false);
    expect(
      await repo.updateForUser("user-1", "tab-1", { label: "Renamed" }),
    ).toBe(true);
    expect(await repo.deleteForUser("user-1", "tab-2")).toBe(1);
    expect(await repo.deleteByUserId("user-1")).toBe(1);
    expect(await repo.deleteByUserId("user-1")).toBe(0);
  });

  it("keeps the saved tabs when a new list is refused", async () => {
    const repo = await createRepository();
    const tab = { id: "a", tabType: "terminal", label: "A", tabOrder: 0 };
    await repo.upsertForUser("user-1", tab);
    await expect(
      repo.replaceForUser("user-1", [{ ...tab, id: "b", hostId: 99 }]),
    ).rejects.toThrow();
    const left = await repo.listRecentForUser("user-1", "2020-01-01");
    expect(left.map(({ id }) => id)).toEqual(["a"]);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { FrameRegistrationRepository } from "../../../database/repositories/frame-registration-repository.js";

describe("FrameRegistrationRepository", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    if (adapter) {
      await adapter.close();
      adapter = null;
    }
  });

  async function createRepository(
    onWrite?: () => void | Promise<void>,
  ): Promise<FrameRegistrationRepository> {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
    `);
    return new FrameRegistrationRepository(context, onWrite);
  }

  async function seed(repo: FrameRegistrationRepository) {
    for (const user of ["user-1", "user-2"]) {
      for (const client of ["web", "desktop"]) {
        await repo.saveMany(user, client, [
          { pluginId: "pve-power", data: `{"v":"${user}"}` },
          { pluginId: "notes", data: `{"v":"${user}"}` },
        ]);
      }
    }
  }

  const pluginsOf = async (
    repo: FrameRegistrationRepository,
    user: string,
    client: string,
  ) =>
    (await repo.findForClient(user, client)).map((row) => row.pluginId).sort();

  it("drops a plugin's rows for every user and client, and nothing else", async () => {
    const onWrite = vi.fn();
    const repo = await createRepository(onWrite);
    await seed(repo);
    onWrite.mockClear();

    expect(await repo.deleteByPluginId("pve-power")).toBe(4);
    expect(onWrite).toHaveBeenCalledOnce();
    for (const user of ["user-1", "user-2"]) {
      for (const client of ["web", "desktop"]) {
        expect(await pluginsOf(repo, user, client)).toEqual(["notes"]);
      }
    }

    onWrite.mockClear();
    expect(await repo.deleteByPluginId("pve-power")).toBe(0);
    expect(onWrite).not.toHaveBeenCalled();
  });

  it("drops one user's rows for every client, and nobody else's", async () => {
    const repo = await createRepository();
    await seed(repo);

    expect(await repo.deleteByUserId("user-1")).toBe(4);
    expect(await pluginsOf(repo, "user-1", "web")).toEqual([]);
    expect(await pluginsOf(repo, "user-1", "desktop")).toEqual([]);
    expect(await pluginsOf(repo, "user-2", "web")).toEqual([
      "notes",
      "pve-power",
    ]);
  });
});

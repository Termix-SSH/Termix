import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { UserPictureRepository } from "../../../database/repositories/user-picture-repository.js";

describe("UserPictureRepository", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    await adapter?.close();
    adapter = null;
  });

  async function createRepository(): Promise<UserPictureRepository> {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
    `);
    return new UserPictureRepository(context);
  }

  const first = { provider: "1", data: "aaaa", etag: "e1" };

  it("saves, replaces and lists pictures without their bytes", async () => {
    const repo = await createRepository();
    expect(await repo.findByUserId("user-1")).toBeNull();

    await repo.save("user-1", first);
    await repo.save("user-1", { provider: "2", data: "bbbb", etag: "e2" });

    expect(await repo.findByUserId("user-1")).toMatchObject({
      provider: "2",
      data: "bbbb",
      etag: "e2",
      shown: true,
    });
    expect(await repo.list()).toEqual([
      { userId: "user-1", etag: "e2", shown: true },
    ]);
  });

  it("keeps the choice to hide across a new picture", async () => {
    const repo = await createRepository();
    expect(await repo.setShown("user-1", false)).toBe(false);
    await repo.save("user-1", first);
    expect(await repo.setShown("user-1", false)).toBe(true);
    await repo.save("user-1", { ...first, data: "cccc", etag: "e3" });
    expect((await repo.findByUserId("user-1"))?.shown).toBe(false);
  });

  it("removes only the picture the named sign in gave", async () => {
    const repo = await createRepository();
    await repo.save("user-1", first);
    await repo.save("user-2", first);

    expect(await repo.delete("user-1", "9")).toBe(false);
    expect(await repo.delete("user-1", "1")).toBe(true);
    expect(await repo.delete("user-2")).toBe(true);
    expect(await repo.list()).toEqual([]);
  });
});

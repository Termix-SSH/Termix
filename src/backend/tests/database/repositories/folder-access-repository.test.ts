import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { FolderAccessRepository } from "../../../database/repositories/folder-access-repository.js";

describe("FolderAccessRepository.renameFolder", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    if (adapter) {
      await adapter.close();
      adapter = null;
    }
  });

  it("only renames the folder and its real subfolders, not wildcard look-alikes", async () => {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('owner', 'alice', 'hash'), ('guest', 'bob', 'hash');
      INSERT INTO folder_access (id, owner_user_id, folder, user_id, granted_by, permission_level)
      VALUES
        (1, 'owner', 'a_b', 'guest', 'owner', 'connect'),
        (2, 'owner', 'a_b / web', 'guest', 'owner', 'connect'),
        (3, 'owner', 'axb / c', 'guest', 'owner', 'connect');
    `);

    await new FolderAccessRepository(context).renameFolder("owner", "a_b", "z");

    expect(
      await adapter.query(sql`SELECT folder FROM folder_access ORDER BY id`),
    ).toEqual([{ folder: "z" }, { folder: "z / web" }, { folder: "axb / c" }]);
  });
});

import { sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { TestSqliteDatabase } from "./test-support.js";
import { HostFolderRepository } from "../../../database/repositories/host-folder-repository.js";

describe("HostFolderRepository", () => {
  let adapter: TestSqliteDatabase | null = null;

  afterEach(async () => {
    if (adapter) {
      await adapter.close();
      adapter = null;
    }
  });

  async function createRepository(
    onWrite?: () => void | Promise<void>,
  ): Promise<{ repository: HostFolderRepository }> {
    adapter = new TestSqliteDatabase();
    const context = await adapter.connect();
    await adapter.exec(`
      INSERT INTO users (id, username, password_hash)
      VALUES ('user-1', 'alice', 'hash'), ('user-2', 'bob', 'hash');
      INSERT INTO ssh_credentials (id, user_id, name, folder, auth_type, username)
      VALUES (1, 'user-1', 'cred-one', 'prod', 'password', 'root'),
        (2, 'user-1', 'cred-two', 'prod / api', 'password', 'root'),
        (3, 'user-2', 'cred-other', 'prod', 'password', 'root');
      INSERT INTO ssh_data (id, user_id, name, ip, port, username, folder, auth_type)
      VALUES
        (1, 'user-1', 'one', '10.0.0.1', 22, 'root', 'prod', 'password'),
        (2, 'user-1', 'two', '10.0.0.2', 22, 'root', 'prod / api', 'password'),
        (3, 'user-2', 'other', '10.0.0.3', 22, 'root', 'prod', 'password');
      INSERT INTO ssh_folders (id, user_id, name, color, icon)
      VALUES
        (1, 'user-1', 'prod', '#111111', 'server'),
        (2, 'user-1', 'prod / api', '#222222', 'box'),
        (3, 'user-2', 'prod', '#333333', 'user');
    `);

    return { repository: new HostFolderRepository(context, onWrite) };
  }

  it("renames folders across hosts, credentials, and folder records", async () => {
    let writes = 0;
    const { repository } = await createRepository(() => {
      writes += 1;
    });

    await expect(
      repository.renameFolder(
        "user-1",
        "prod",
        "ops",
        "2026-01-01T00:00:00.000Z",
      ),
    ).resolves.toEqual({ updatedHosts: 2, updatedCredentials: 2 });

    // Portable on purpose: the rename builds the child path with string
    // concatenation, which is the one place a dialect difference shows up as
    // wrong data rather than an error.
    expect(
      await adapter!.query(
        sql`SELECT folder FROM ssh_data WHERE user_id = 'user-1' ORDER BY id`,
      ),
    ).toEqual([{ folder: "ops" }, { folder: "ops / api" }]);
    expect(
      await adapter!.query(
        sql`SELECT folder FROM ssh_credentials WHERE user_id = 'user-1' ORDER BY id`,
      ),
    ).toEqual([{ folder: "ops" }, { folder: "ops / api" }]);
    expect(
      await adapter!.query(
        sql`SELECT name FROM ssh_folders WHERE user_id = 'user-1' ORDER BY id`,
      ),
    ).toEqual([{ name: "ops" }, { name: "ops / api" }]);
    expect(writes).toBe(1);
  });

  it("does not treat _ and % in a folder name as wildcards when renaming", async () => {
    const { repository } = await createRepository();
    await adapter!.exec(`
      INSERT INTO ssh_data (id, user_id, name, ip, port, username, folder, auth_type)
      VALUES
        (10, 'user-1', 'u1', '10.0.1.1', 22, 'root', 'a_b', 'password'),
        (11, 'user-1', 'u2', '10.0.1.2', 22, 'root', 'a_b / web', 'password'),
        (12, 'user-1', 'u3', '10.0.1.3', 22, 'root', 'axb / c', 'password'),
        (13, 'user-1', 'u4', '10.0.1.4', 22, 'root', 'a%', 'password'),
        (14, 'user-1', 'u5', '10.0.1.5', 22, 'root', 'azz / d', 'password');
      INSERT INTO ssh_folders (id, user_id, name)
      VALUES (10, 'user-1', 'a_b'), (11, 'user-1', 'a_b / web'), (12, 'user-1', 'axb / c');
    `);

    expect(
      (await repository.listHostsInFolder("user-1", "a_b")).map((h) => h.name),
    ).toEqual(["u1", "u2"]);

    await repository.renameFolder("user-1", "a_b", "z");
    expect(
      await adapter!.query(
        sql`SELECT folder FROM ssh_data WHERE id >= 10 ORDER BY id`,
      ),
    ).toEqual([
      { folder: "z" },
      { folder: "z / web" },
      { folder: "axb / c" },
      { folder: "a%" },
      { folder: "azz / d" },
    ]);
    expect(
      await adapter!.query(
        sql`SELECT name FROM ssh_folders WHERE id >= 10 ORDER BY id`,
      ),
    ).toEqual([{ name: "z" }, { name: "z / web" }, { name: "axb / c" }]);

    await repository.renameFolder("user-1", "a%", "q");
    expect(
      await adapter!.query(sql`SELECT folder FROM ssh_data WHERE id = 13`),
    ).toEqual([{ folder: "q" }]);
    expect(
      await adapter!.query(sql`SELECT folder FROM ssh_data WHERE id = 14`),
    ).toEqual([{ folder: "azz / d" }]);
  });

  it("lists folders and upserts metadata", async () => {
    let writes = 0;
    const { repository } = await createRepository(() => {
      writes += 1;
    });

    await expect(repository.listFolders("user-1")).resolves.toHaveLength(2);
    await expect(
      repository.upsertMetadata(
        "user-1",
        "prod",
        "#abcdef",
        "folder",
        "2026-02-01T00:00:00.000Z",
      ),
    ).resolves.toMatchObject({
      created: false,
      folder: { color: "#abcdef", icon: "folder" },
    });
    await expect(
      repository.upsertMetadata(
        "user-1",
        "new",
        null,
        null,
        "2026-03-01T00:00:00.000Z",
      ),
    ).resolves.toMatchObject({
      created: true,
      folder: { name: "new" },
    });
    expect(writes).toBe(2);
  });

  it("lists and deletes hosts and folder records in a folder tree", async () => {
    let writes = 0;
    const { repository } = await createRepository(() => {
      writes += 1;
    });

    const hostsToDelete = await repository.listHostsInFolder("user-1", "prod");
    expect(hostsToDelete.map((host) => host.id)).toEqual([1, 2]);

    await repository.deleteHostsAndFolderRecords("user-1", "prod");

    expect(
      await adapter!.query(sql`SELECT id FROM ssh_data ORDER BY id`),
    ).toEqual([{ id: 3 }]);
    expect(
      await adapter!.query(sql`SELECT id FROM ssh_folders ORDER BY id`),
    ).toEqual([{ id: 3 }]);
    expect(writes).toBe(1);
  });

  it("takes the settings of a deleted folder's hosts along", async () => {
    const { repository } = await createRepository(() => {});
    await adapter!.exec(`
      INSERT INTO plugins (id, name, version, manifest_json) VALUES ('tunnels', 'Tunnels', '1.0.0', '{}');
      INSERT INTO plugin_settings (plugin_id, scope, scope_id, key, value) VALUES
        ('tunnels', 'host', '1', 'a', '1'),
        ('tunnels', 'host', '3', 'a', '1'),
        ('tunnels', 'user', '1', 'a', '1');
    `);
    await repository.deleteHostsAndFolderRecords("user-1", "prod");
    expect(
      await adapter!.query(
        sql`SELECT scope, scope_id FROM plugin_settings ORDER BY scope_id DESC`,
      ),
    ).toEqual([
      { scope: "host", scope_id: "3" },
      { scope: "user", scope_id: "1" },
    ]);
  });

  it("deletes folder records for a user", async () => {
    let writes = 0;
    const { repository } = await createRepository(() => {
      writes += 1;
    });

    await expect(repository.deleteByUserId("user-1")).resolves.toBe(2);

    expect(
      await adapter!.query(sql`SELECT id FROM ssh_data ORDER BY id`),
    ).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }]);
    expect(
      await adapter!.query(sql`SELECT id FROM ssh_folders ORDER BY id`),
    ).toEqual([{ id: 3 }]);
    expect(writes).toBe(1);
  });

  it("sets sortOrder on existing folder rows", async () => {
    let writes = 0;
    const { repository } = await createRepository(() => {
      writes += 1;
    });

    const updated = await repository.reorderFolders(
      "user-1",
      [
        { name: "prod", sortOrder: 2000 },
        { name: "prod / api", sortOrder: 1000 },
      ],
      "2026-04-01T00:00:00.000Z",
    );
    expect(updated).toBe(2);
    expect(writes).toBe(1);

    expect(
      await adapter!.query(
        sql`SELECT name, sort_order FROM ssh_folders WHERE user_id = 'user-1' ORDER BY id`,
      ),
    ).toEqual([
      { name: "prod", sort_order: 2000 },
      { name: "prod / api", sort_order: 1000 },
    ]);
  });

  it("creates a folder row when reordering a folder with no existing metadata", async () => {
    const { repository } = await createRepository();

    const updated = await repository.reorderFolders(
      "user-1",
      [{ name: "implicit-folder", sortOrder: 500 }],
      "2026-04-01T00:00:00.000Z",
    );
    expect(updated).toBe(1);

    expect(
      await adapter!.query(
        sql`SELECT name, sort_order FROM ssh_folders WHERE name = 'implicit-folder'`,
      ),
    ).toEqual([{ name: "implicit-folder", sort_order: 500 }]);
  });

  it("no-ops on an empty positions array", async () => {
    const { repository } = await createRepository();
    await expect(repository.reorderFolders("user-1", [])).resolves.toBe(0);
  });
});

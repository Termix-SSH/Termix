import { afterEach, beforeEach, describe, expect, it } from "vitest";
import express, { type RequestHandler } from "express";
import request from "supertest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";

const FOLDER = "Shared with Alice";
let world: World;

const sharedWithAlice = (hostId: number) =>
  world.rows(
    "SELECT permission_level FROM host_access WHERE host_id = ? AND user_id = ?",
    hostId,
    ALICE,
  );
const row = (name: string, password = "first") => ({
  name,
  ip: `${name}.example`,
  port: 22,
  username: "root",
  authType: "password",
  password,
  folder: FOLDER,
});

beforeEach(async () => {
  world = await openWorld();
  world.sqlite.exec("DELETE FROM folder_access");
  const { createCurrentFolderAccessRepository } =
    await import("../../database/repositories/factory.js");
  await createCurrentFolderAccessRepository().upsert({
    ownerUserId: TEST_USER,
    folder: FOLDER,
    grantedBy: TEST_USER,
    permissionLevel: "connect",
    expiresAt: null,
    target: { targetType: "user", targetUserId: ALICE },
  });
});
afterEach(() => world.close());

describe("shares that follow a host write", () => {
  it("shares an imported host like the rest of its folder", async () => {
    const { runBulkImport } = await import("../../hosts/import/host-import.js");
    const { createdHostIds } = await runBulkImport(TEST_USER, {
      hosts: [row("imported")],
    });
    expect(sharedWithAlice(createdHostIds[0])).toEqual([
      { permission_level: "connect" },
    ]);
  });

  it("hands the new login on when an import overwrites a shared host", async () => {
    const { runBulkImport } = await import("../../hosts/import/host-import.js");
    const { createdHostIds } = await runBulkImport(TEST_USER, {
      hosts: [row("again")],
    });
    const [id] = createdHostIds;
    world.sqlite
      .prepare("UPDATE ssh_data SET share_ssh_auth = 1 WHERE id = ?")
      .run(id);
    const { SharedHostSecretsManager } =
      await import("../../rbac/shared-host-secrets-manager.js");
    const savedPassword = async () => {
      const copy =
        await SharedHostSecretsManager.getInstance().getSecretForUser(
          id,
          ALICE,
          "ssh",
        );
      return copy?.password;
    };
    await SharedHostSecretsManager.getInstance().resyncHost(id);
    expect(await savedPassword()).toBe("first");
    await runBulkImport(TEST_USER, {
      hosts: [row("again", "second")],
      overwrite: true,
    });
    expect(await savedPassword()).toBe("second");
  });

  it("shares hosts that are moved into the folder together", async () => {
    const { registerHostBulkRoutes } =
      await import("../../hosts/routes/host-bulk-routes.js");
    const { runBulkImport } = await import("../../hosts/import/host-import.js");
    const { createdHostIds: hostIds } = await runBulkImport(TEST_USER, {
      hosts: [
        { ...row("one"), folder: "Other" },
        { ...row("two"), folder: "Other" },
      ],
    });
    expect(hostIds.flatMap(sharedWithAlice)).toEqual([]);

    const pass: RequestHandler = (req, _res, next) => {
      (req as unknown as { userId: string }).userId = TEST_USER;
      next();
    };
    const router = express.Router();
    registerHostBulkRoutes(router, pass, pass, pass);
    const server = express().use(express.json()).use(router);
    await request(server)
      .patch("/bulk-update")
      .send({ hostIds, updates: { folder: FOLDER } })
      .expect(200);
    expect(hostIds.flatMap(sharedWithAlice)).toHaveLength(2);
  });

  it("shares a host a feature creates or moves, and not one it only edits", async () => {
    const { createHostWrites } = await import("../../hosts/host-writes.js");
    const { runAsActor } = await import("../../plugins/actor.js");
    const writes = createHostWrites({ id: "test", audit: async () => {} });
    await runAsActor(TEST_USER, "asUser", async () => {
      const made = await writes.create(row("made") as never);
      expect(sharedWithAlice(made.id)).toHaveLength(1);

      const moved = await writes.create({
        ...row("moved"),
        folder: "Other",
      } as never);
      await writes.update(moved.id, { folder: FOLDER });
      expect(sharedWithAlice(moved.id)).toHaveLength(1);

      // Unshared on purpose, so an edit in place leaves it that way.
      world.sqlite
        .prepare("DELETE FROM host_access WHERE host_id = ?")
        .run(moved.id);
      await writes.update(moved.id, { notes: "hello" });
      expect(sharedWithAlice(moved.id)).toEqual([]);
    });
  });

  describe("access taken away from one host of a shared folder", () => {
    async function unshared(name: string) {
      const { runBulkImport } =
        await import("../../hosts/import/host-import.js");
      const { createdHostIds } = await runBulkImport(TEST_USER, {
        hosts: [row(name)],
      });
      const [id] = createdHostIds;
      expect(sharedWithAlice(id)).toHaveLength(1);
      world.sqlite.prepare("DELETE FROM host_access WHERE host_id = ?").run(id);
      return id;
    }

    it("stays away after the host is edited", async () => {
      const id = await unshared("edited");
      const { saveHostEdit } = await import("../../hosts/host-update.js");
      const edit = { name: "edited", notes: "hello", folder: FOLDER };
      expect(
        await saveHostEdit({
          userId: TEST_USER,
          hostId: String(id),
          hostData: edit,
          columns: { ...edit },
          protocolAuthPatch: null,
          requestMeta: {} as never,
        }),
      ).toMatchObject({ host: { notes: "hello" } });
      expect(sharedWithAlice(id)).toEqual([]);
    });

    it("stays away after an import overwrites the host", async () => {
      const id = await unshared("overwritten");
      const { runBulkImport } =
        await import("../../hosts/import/host-import.js");
      const { updated } = await runBulkImport(TEST_USER, {
        hosts: [row("overwritten", "second")],
        overwrite: true,
      });
      expect(updated).toBe(1);
      expect(sharedWithAlice(id)).toEqual([]);
    });

    it("stays away when the host is put in the folder it is in", async () => {
      const id = await unshared("again");
      const { applyBulkUpdate } = await import("../../hosts/bulk-update.js");
      await applyBulkUpdate(
        TEST_USER,
        { hostIds: [id], updates: { folder: FOLDER } } as never,
        {} as never,
      );
      expect(sharedWithAlice(id)).toEqual([]);
    });

    it("stays away when the host moves to a folder inside", async () => {
      const id = await unshared("deeper");
      const { applyBulkUpdate } = await import("../../hosts/bulk-update.js");
      await applyBulkUpdate(
        TEST_USER,
        { hostIds: [id], updates: { folder: `${FOLDER} / Web` } } as never,
        {} as never,
      );
      expect(sharedWithAlice(id)).toEqual([]);
    });

    it("stays away after a linked desktop sends the host", async () => {
      const id = await unshared("synced");
      const push = await import("../../sync/server/push.js");
      const store = await import("../../sync/store.js");
      const registry = await import("../../plugins/sync-registry.js");
      const feed = await import("../../sync/server/feed.js");
      await feed.reconcileUser(TEST_USER, { force: true });
      const [{ syncId }] = world.rows(
        "SELECT sync_id AS syncId FROM ssh_data WHERE id = ?",
        id,
      ) as Array<{ syncId: string }>;
      const stored = await store.loadWireRow(
        registry.getEntity("hosts")!,
        TEST_USER,
        syncId,
        store.createResolvers(TEST_USER, () => undefined),
      );
      const send = async (change: Record<string, unknown>) => {
        const [{ revision }] = world.rows(
          "SELECT revision FROM sync_records WHERE entity_type = 'hosts' AND sync_id = ?",
          syncId,
        ) as Array<{ revision: number }>;
        expect(
          await push.applyPush(TEST_USER, [
            {
              entityType: "hosts",
              syncId,
              op: "upsert",
              baseRevision: revision,
              row: { ...stored!.wire, ...change },
            },
          ]),
        ).toMatchObject([{ status: "ok" }]);
      };
      await send({ notes: "from the desktop" });
      expect(sharedWithAlice(id)).toEqual([]);
      await send({ folder: "Other" });
      await send({ folder: FOLDER });
      expect(sharedWithAlice(id)).toHaveLength(1);
    });
  });

  describe("renaming a folder", () => {
    const share = async (folder: string, permissionLevel: string) => {
      const { createCurrentFolderAccessRepository } =
        await import("../../database/repositories/factory.js");
      await createCurrentFolderAccessRepository().upsert({
        ownerUserId: TEST_USER,
        folder,
        grantedBy: TEST_USER,
        permissionLevel,
        expiresAt: null,
        target: { targetType: "user", targetUserId: ALICE },
      });
    };
    const make = async (name: string, folder: string) => {
      const { runBulkImport } =
        await import("../../hosts/import/host-import.js");
      const { createdHostIds } = await runBulkImport(TEST_USER, {
        hosts: [{ ...row(name), folder }],
      });
      return createdHostIds[0];
    };
    const rename = async (oldName: string, newName: string) => {
      const { renameFolderWithShares } =
        await import("../../rbac/folder-access-inheritance.js");
      return renameFolderWithShares(TEST_USER, oldName, newName);
    };
    const rules = () =>
      world.rows(
        "SELECT folder, permission_level AS level FROM folder_access ORDER BY folder",
      );

    it("gives its hosts the shares of the folder it is moved into", async () => {
      const top = await make("top", "Lab");
      const inner = await make("inner", "Lab / Rack");
      const other = await make("other", "Labels");
      expect(await rename("Lab", `${FOLDER} / Lab`)).toMatchObject({
        updatedHosts: 2,
      });
      expect(sharedWithAlice(top)).toEqual([{ permission_level: "connect" }]);
      expect(sharedWithAlice(inner)).toEqual([{ permission_level: "connect" }]);
      expect(sharedWithAlice(other)).toEqual([]);
    });

    it("does not give back access taken away from one of its hosts", async () => {
      const id = await make("kept", FOLDER);
      world.sqlite.prepare("DELETE FROM host_access WHERE host_id = ?").run(id);
      await rename(FOLDER, "New name");
      expect(rules()).toEqual([{ folder: "New name", level: "connect" }]);
      expect(sharedWithAlice(id)).toEqual([]);
    });

    it("keeps one rule per person when the new name is shared too", async () => {
      await share("Lab", "manage");
      await share("Lab / Rack", "edit");
      const id = await make("joins", "Lab");
      expect(sharedWithAlice(id)).toEqual([{ permission_level: "manage" }]);
      await rename("Lab", FOLDER);
      expect(rules()).toEqual([
        { folder: FOLDER, level: "connect" },
        { folder: `${FOLDER} / Rack`, level: "edit" },
      ]);
      expect(sharedWithAlice(id)).toEqual([{ permission_level: "connect" }]);
    });

    it("lets the closest folder decide the level", async () => {
      await share(`${FOLDER} / Web`, "view");
      await share("Web", "manage");
      const id = await make("closest", `${FOLDER} / Web`);
      expect(sharedWithAlice(id)).toEqual([{ permission_level: "view" }]);
    });
  });

  it("follows a folder a linked desktop renames", async () => {
    world.sqlite.exec(
      `INSERT INTO ssh_folders (user_id, name, sync_id) VALUES ('${TEST_USER}', '${FOLDER}', 'folder-s')`,
    );
    const push = await import("../../sync/server/push.js");
    const feed = await import("../../sync/server/feed.js");
    await feed.reconcileUser(TEST_USER, { force: true });
    const [{ revision }] = world.rows(
      "SELECT revision FROM sync_records WHERE entity_type = 'sshFolders' AND sync_id = 'folder-s'",
    ) as Array<{ revision: number }>;
    expect(
      await push.applyPush(TEST_USER, [
        {
          entityType: "sshFolders",
          syncId: "folder-s",
          op: "upsert",
          baseRevision: revision,
          row: { syncId: "folder-s", name: "Renamed" },
        },
      ]),
    ).toMatchObject([{ status: "ok" }]);
    expect(world.rows("SELECT folder FROM folder_access")).toEqual([
      { folder: "Renamed" },
    ]);
  });
});

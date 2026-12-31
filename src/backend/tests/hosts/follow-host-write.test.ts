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
});

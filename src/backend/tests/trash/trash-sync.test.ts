import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  openWorld,
  TEST_USER,
  WEB_01,
  WEB_01_SYNC_ID,
  type World,
} from "./trash-world.js";

/** Released desktops know nothing of the trash: they send deletes and creates. */

let world: World;
let push: typeof import("../../sync/server/push.js");
let trash: typeof import("../../trash/trash.js");
let sync: typeof import("../../trash/sync.js");
let hosts: typeof import("../../hosts/delete-host.js");
let store: typeof import("../../sync/store.js");
let registry: typeof import("../../plugins/sync-registry.js");
let feed: typeof import("../../sync/server/feed.js");

beforeAll(async () => {
  world = await openWorld();
  push = await import("../../sync/server/push.js");
  trash = await import("../../trash/trash.js");
  sync = await import("../../trash/sync.js");
  hosts = await import("../../hosts/delete-host.js");
  store = await import("../../sync/store.js");
  registry = await import("../../plugins/sync-registry.js");
  feed = await import("../../sync/server/feed.js");
  await feed.reconcileUser(TEST_USER, { force: true });
}, 60_000);

afterAll(() => world?.close());
beforeEach(() => {
  world.sqlite.exec("SAVEPOINT test");
  return () => world.sqlite.exec("ROLLBACK TO test; RELEASE test");
});

const kinds = ["host", "folder"] as const;
const listed = () => trash.listTrash(TEST_USER, [...kinds]);

function revision(entityType: string, syncId: string): number {
  const [row] = world.rows(
    "SELECT revision FROM sync_records WHERE entity_type = ? AND sync_id = ?",
    entityType,
    syncId,
  );
  return Number(row?.revision ?? 0);
}

const wire = async (entityType: string, syncId: string) => {
  const row = await store.loadWireRow(
    registry.getEntity(entityType)!,
    TEST_USER,
    syncId,
    store.createResolvers(TEST_USER, () => undefined),
  );
  return row!.wire;
};

const remove = (entityType: string, syncId: string) =>
  push.applyPush(TEST_USER, [
    {
      entityType,
      syncId,
      op: "delete",
      baseRevision: revision(entityType, syncId),
    },
  ]);

describe("a released desktop", () => {
  it("deletes into the trash and brings back everything by adding it again", async () => {
    const row = await wire("hosts", WEB_01_SYNC_ID);
    const shares = () =>
      world.rows("SELECT * FROM host_access WHERE host_id = ?", WEB_01);
    const tunnels = () =>
      world.rows("SELECT * FROM p_tunnels_ssh WHERE host_id = ?", WEB_01);
    const before = [shares(), tunnels()];
    expect(before.map((rows) => rows.length)).toEqual([1, 1]);

    expect(await remove("hosts", WEB_01_SYNC_ID)).toMatchObject([
      { status: "ok" },
    ]);
    expect(await listed()).toMatchObject([
      { kind: "host", name: "web-01.prod" },
    ]);
    expect(shares()).toEqual([]);

    const back = await push.applyPush(TEST_USER, [
      {
        entityType: "hosts",
        syncId: WEB_01_SYNC_ID,
        op: "upsert",
        baseRevision: revision("hosts", WEB_01_SYNC_ID),
        row: { ...row, name: "renamed on the desktop" },
      },
    ]);
    expect(back).toMatchObject([{ status: "ok" }]);
    expect(
      world.rows(
        "SELECT id, name FROM ssh_data WHERE sync_id = ?",
        WEB_01_SYNC_ID,
      ),
    ).toEqual([{ id: WEB_01, name: "renamed on the desktop" }]);
    expect([shares(), tunnels()]).toEqual(before);
    expect(await listed()).toEqual([]);
  });

  it("sees a normal delete and a normal create when it happens on the server", async () => {
    const change = async (since: number) =>
      (
        world.rows(
          "SELECT sync_id AS syncId, deleted, revision FROM sync_records WHERE entity_type = 'hosts' AND sync_id = ? AND revision > ?",
          WEB_01_SYNC_ID,
          since,
        ) as Array<{ deleted: number; revision: number }>
      )[0];
    const start = revision("hosts", WEB_01_SYNC_ID);
    const deleted = await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    await feed.reconcileUser(TEST_USER, { force: true });
    const gone = await change(start);
    expect(gone.deleted).toBe(1);
    await trash.restoreFromTrash(TEST_USER, deleted!.trashId!, ["host"]);
    await feed.reconcileUser(TEST_USER, { force: true });
    expect((await change(gone.revision)).deleted).toBe(0);
  });

  it("sends a folder's hosts one by one, which end up in one item", async () => {
    world.sqlite.exec(`
      UPDATE ssh_data SET folder = 'Production / Web' WHERE id IN (2, 3);
      INSERT INTO ssh_folders (user_id, name, color, sync_id) VALUES
        ('${TEST_USER}', 'Production', 'red', 'folder-a'),
        ('${TEST_USER}', 'Production / Web', 'blue', 'folder-b');
    `);
    await feed.reconcileUser(TEST_USER, { force: true });
    const ids = world.rows(
      "SELECT sync_id AS id FROM ssh_data WHERE id IN (2, 3)",
    ) as Array<{ id: string }>;
    const op = (entityType: string, syncId: string) => ({
      entityType,
      syncId,
      op: "delete" as const,
      baseRevision: revision(entityType, syncId),
    });
    const results = await push.applyPush(TEST_USER, [
      ...ids.map(({ id }) => op("hosts", id)),
      op("sshFolders", "folder-a"),
      op("sshFolders", "folder-b"),
    ]);
    expect(results.map((result) => result.status)).toEqual(Array(4).fill("ok"));
    const [item, ...rest] = await listed();
    expect(rest).toEqual([]);
    expect(item).toMatchObject({
      kind: "folder",
      name: "Production",
      hosts: 2,
    });
    await trash.restoreFromTrash(TEST_USER, item.id, [...kinds]);
    expect(
      world.rows("SELECT name, color FROM ssh_folders ORDER BY name"),
    ).toEqual([
      { name: "Production", color: "red" },
      { name: "Production / Web", color: "blue" },
    ]);
    expect(
      world.rows("SELECT id FROM ssh_data WHERE folder = 'Production / Web'"),
    ).toHaveLength(2);
  });
});

describe("deleted for good", () => {
  const ref = { entityType: "hosts", syncId: WEB_01_SYNC_ID };

  it("on a desktop takes it out of the server's trash", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    const answer = await sync.answerTrash(TEST_USER, [ref]);
    expect(answer).toEqual({ days: 30, purged: [ref] });
    expect(await listed()).toEqual([]);
  });

  it("is not something to ask for another kind of data", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    await sync.answerTrash(TEST_USER, [
      { entityType: "snippets", syncId: WEB_01_SYNC_ID },
    ]);
    expect(await listed()).toHaveLength(1);
  });

  it("on the server takes it out of the desktop's trash", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    const prepared = await sync.prepareTrash(TEST_USER);
    expect(prepared?.purge).toEqual([]);
    await prepared!.settle({ days: 30, purged: [ref] }, () => true);
    expect(await listed()).toEqual([]);
  });

  it("follows the server's days, only for what the server knew", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    world.sqlite.exec("UPDATE trash_items SET deleted_at = '2026-01-01'");
    const settle = async (known: boolean) =>
      (await sync.prepareTrash(TEST_USER))!.settle(
        { days: 30, purged: [] },
        () => known,
      );
    await settle(false);
    expect(await listed()).toHaveLength(1);
    await settle(true);
    expect(await listed()).toEqual([]);
  });

  it("is told to the server once", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01, { mode: "forGood" });
    const prepared = await sync.prepareTrash(TEST_USER);
    expect(prepared?.purge).toEqual([ref]);
    // An older server has no trash to tell.
    await prepared!.settle(null, () => true);
    expect(await sync.prepareTrash(TEST_USER)).toBeNull();
  });

  it("is forgotten once the record lives again", async () => {
    const row = await wire("hosts", WEB_01_SYNC_ID);
    await hosts.deleteOwnedHost(TEST_USER, WEB_01, { mode: "forGood" });
    await feed.reconcileUser(TEST_USER, { force: true });
    await push.applyPush(TEST_USER, [
      {
        ...ref,
        op: "upsert",
        baseRevision: revision("hosts", ref.syncId),
        row,
      },
    ]);
    expect((await sync.answerTrash(TEST_USER, [])).purged).toEqual([]);
  });
});

describe("the list a desktop sends", () => {
  it("is checked", () => {
    expect(sync.parseTrashRefs(undefined)).toEqual([]);
    expect(sync.parseTrashRefs({ purge: "x" })).toBeNull();
    expect(sync.parseTrashRefs({ purge: [null] })).toBeNull();
    expect(
      sync.parseTrashRefs({ purge: [{ entityType: "hosts", syncId: "" }] }),
    ).toBeNull();
    expect(
      sync.parseTrashRefs({
        purge: Array(1001).fill({ entityType: "hosts", syncId: "a" }),
      }),
    ).toBeNull();
    expect(
      sync.parseTrashRefs({
        purge: [{ entityType: "hosts", syncId: "a", more: 1 }],
      }),
    ).toEqual([{ entityType: "hosts", syncId: "a" }]);
  });
});

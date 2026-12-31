import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openWorld, TEST_USER, type World } from "../../trash/trash-world.js";
import type { SourceType } from "../../../hosts/sources/types.js";

/**
 * A host whose machine vanished, on a real database with the real host writes
 * and trash: its notes and login are never lost.
 */

let world: World;
let sync: (machines: string[]) => Promise<{ deleted: number; gone: number }>;
let trash: typeof import("../../../trash/trash.js");

beforeAll(async () => {
  world = await openWorld();
  trash = await import("../../../trash/trash.js");
  const { createHostWrites } = await import("../../../hosts/host-writes.js");
  const { runAsActor } = await import("../../../plugins/actor.js");
  const { reconcile } = await import("../../../hosts/sources/reconcile.js");
  const { createCurrentHostSourceRepository } =
    await import("../../../database/repositories/factory.js");

  const store = createCurrentHostSourceRepository();
  const source = await store.create({
    userId: TEST_USER,
    type: "proxmox",
    name: "Lab",
    config: "{}",
    authType: "none",
    placement: "folder",
    keepInSync: true,
    intervalMinutes: 60,
    onGone: "delete",
  });
  const writes = createHostWrites({ id: "proxmox", audit: async () => {} });
  const type: SourceType = {
    id: "proxmox",
    featureId: "proxmox",
    nameKey: "test",
    fields: [],
    goneTag: "proxmox-missing",
    hosts: writes,
    list: async () => ({ machines: [] }),
  };
  sync = (ids) =>
    runAsActor(TEST_USER, "asUser", () =>
      reconcile({
        source,
        config: {},
        type,
        listing: {
          machines: ids.map((id) => ({
            id,
            name: `vanish-${id}`,
            addresses: [`10.20.0.${id}`],
            tags: [],
          })),
        },
        store,
      }),
    );
  await sync(["1", "2", "3"]);
  const { createCurrentHostRepository } =
    await import("../../../database/repositories/factory.js");
  for (const name of ["vanish-1", "vanish-2"]) {
    await createCurrentHostRepository().updateEncryptedForUser(
      TEST_USER,
      host(name)!.id as number,
      { notes: `notes of ${name}`, authType: "password", password: "kept" },
    );
  }
}, 60_000);

afterAll(() => world?.close());

function host(name: string) {
  return world.rows("SELECT * FROM ssh_data WHERE name = ?", name)[0];
}

async function login(id: number) {
  const { resolveHostById } = await import("../../../hosts/host-resolver.js");
  return resolveHostById(id, TEST_USER);
}

describe("a host that vanished at its source", () => {
  it("goes to the trash with its notes and login", async () => {
    const id = host("vanish-1")!.id as number;

    expect(await sync(["2", "3"])).toMatchObject({ deleted: 1 });
    expect(host("vanish-1")).toBeUndefined();

    const [item] = await trash.listTrash(TEST_USER, ["host"]);
    expect(item.name).toBe("vanish-1");
    await trash.restoreFromTrash(TEST_USER, item.id, ["host"]);
    expect(host("vanish-1")).toMatchObject({ notes: "notes of vanish-1" });
    expect((await login(id))?.password).toBe("kept");
  });

  it("is kept and tagged instead while the trash is off", async () => {
    const { createCurrentSettingsRepository } =
      await import("../../../database/repositories/factory.js");
    await createCurrentSettingsRepository().set(trash.TRASH_DAYS_SETTING, "0");
    const id = host("vanish-2")!.id as number;

    expect(await sync(["3"])).toMatchObject({ deleted: 0 });
    expect(host("vanish-2")).toMatchObject({
      notes: "notes of vanish-2",
      tags: "proxmox-missing",
    });
    expect((await login(id))?.password).toBe("kept");
  });
});

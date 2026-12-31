import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALICE, TEST_USER } from "../trash/trash-world.js";
import {
  advance,
  openSides,
  wireOf,
  type Desktop,
  type Raw,
  type Side,
  type Sides,
} from "./model/sides.js";

/** A server and its desktops, one story at a time. model.test.ts mixes them. */

let sides: Sides;
let server: Side;
let laptop: Desktop;
let ids = 0;

beforeEach(async () => {
  sides = await openSides(1);
  server = sides.server;
  // Only what a test makes itself.
  for (const table of ["ssh_data", "ssh_credentials", "ssh_folders"]) {
    server.exec(`DELETE FROM ${table} WHERE user_id = ?`, TEST_USER);
  }
  laptop = await sides.addDesktop("laptop");
});
afterEach(() => sides.close());

async function addHost(
  side: Side,
  values: Raw = {},
  owner = TEST_USER,
): Promise<string> {
  const syncId = `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
  await side.run(() =>
    sides.modules.factory
      .createCurrentHostRepository()
      .createEncryptedForUser(owner, {
        userId: owner,
        syncId,
        connectionType: "ssh",
        name: "web",
        ip: "10.0.0.1",
        port: 22,
        username: "root",
        authType: "password",
        password: "first",
        ...values,
      } as never),
  );
  return syncId;
}

async function addCredential(side: Side, name = "login"): Promise<string> {
  const syncId = `00000000-0000-4000-9000-${String(++ids).padStart(12, "0")}`;
  await side.run(() =>
    sides.modules.factory
      .createCurrentCredentialRepository()
      .createEncryptedForUser(TEST_USER, {
        userId: TEST_USER,
        syncId,
        name,
        authType: "password",
        username: "deploy",
        password: "secret",
        usageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as never),
  );
  return syncId;
}

const idOf = (side: Side, syncId: string, table = "ssh_data"): number =>
  Number(
    side.rows(
      `SELECT id FROM ${table} WHERE sync_id = ? AND user_id = ?`,
      syncId,
      TEST_USER,
    )[0]?.id,
  );

async function edit(side: Side, syncId: string, change: Raw): Promise<void> {
  advance(60_000);
  await side.run(() =>
    sides.modules.factory
      .createCurrentHostRepository()
      .updateEncryptedForUser(TEST_USER, idOf(side, syncId), change as never),
  );
}

async function hostOn(side: Side, syncId: string): Promise<Raw | undefined> {
  return (await wireOf(sides, side)).get("hosts")?.get(syncId);
}

/** The server takes what this device sends, but the device never hears it. */
async function loseThePushAnswer(): Promise<void> {
  const { network } = laptop;
  // A pass asks for the server's version first.
  network.breaksAt = network.requests + 2;
  await laptop.sync();
  network.offline = false;
}

const conflictsOf = (desktop: Desktop) =>
  desktop.run(async () =>
    (await desktop.host.replica.conflicts.list(TEST_USER)).map(
      (conflict) => JSON.parse(conflict.localRow) as Raw,
    ),
  );

describe("after an update", () => {
  /** The desktop as an older app left it: without the new column's value. */
  async function forgetColor(side: Side, syncId: string): Promise<void> {
    side.exec("UPDATE ssh_data SET color = NULL WHERE sync_id = ?", syncId);
    await side.run(async () => {
      const row = await laptop.host.replica.loadRow(
        "hosts",
        TEST_USER,
        syncId,
        laptop.host.replica.resolvers(TEST_USER),
      );
      side.exec(
        "UPDATE sync_records SET hash = ? WHERE sync_id = ?",
        row!.hash,
        syncId,
      );
      const link = await laptop.host.links.get(TEST_USER);
      await laptop.host.links.update(
        { options: { ...link!.options, versions: "26.12.2 27.1.0" } },
        TEST_USER,
      );
    });
  }

  it("a new field the server already had is filled in, not cleared", async () => {
    const syncId = await addHost(server, { color: "#ff0000" });
    const other = await addHost(server, { name: "db", color: "#00ff00" });
    await laptop.sync();
    await forgetColor(laptop, syncId);
    await forgetColor(laptop, other);
    await edit(laptop, syncId, { name: "web 2" });

    await laptop.sync();

    for (const side of [server, laptop]) {
      expect(await hostOn(side, syncId)).toMatchObject({
        name: "web 2",
        color: "#ff0000",
      });
      expect(await hostOn(side, other)).toMatchObject({ color: "#00ff00" });
    }
    expect(await conflictsOf(laptop)).toEqual([]);
  });

  it("a new field only this device had goes to the updated server", async () => {
    sides.version = "26.12.2";
    const syncId = await addHost(laptop, { color: "#ff0000" });
    await laptop.sync();
    // The old server had no place for it.
    server.exec("UPDATE ssh_data SET color = NULL WHERE sync_id = ?", syncId);
    await laptop.sync();
    laptop.exec(
      "UPDATE ssh_data SET color = '#ff0000' WHERE sync_id = ?",
      syncId,
    );
    server.exec("UPDATE ssh_data SET name = 'web 2' WHERE sync_id = ?", syncId);
    await laptop.run(async () => {
      const { replica } = laptop.host;
      const row = await replica.loadRow(
        "hosts",
        TEST_USER,
        syncId,
        replica.resolvers(TEST_USER),
      );
      laptop.exec(
        "UPDATE sync_records SET hash = ? WHERE sync_id = ?",
        row!.hash,
        syncId,
      );
    });
    sides.version = "27.1.0";

    await laptop.sync();

    for (const side of [server, laptop]) {
      expect(await hostOn(side, syncId)).toMatchObject({
        name: "web 2",
        color: "#ff0000",
      });
    }
    expect((await laptop.link())?.serverVersion).toBe("27.1.0");
  });

  it("a password date both sides made up is no conflict", async () => {
    const syncId = await addCredential(server);
    await laptop.sync();
    server.exec(
      "UPDATE ssh_credentials SET secret_changed_at = '2026-01-01', name = 'renamed' WHERE sync_id = ?",
      syncId,
    );
    laptop.exec(
      "UPDATE ssh_credentials SET secret_changed_at = NULL WHERE sync_id = ?",
      syncId,
    );
    await laptop.run(async () => {
      const { replica, links } = laptop.host;
      const row = await replica.loadRow(
        "sshCredentials",
        TEST_USER,
        syncId,
        replica.resolvers(TEST_USER),
      );
      laptop.exec(
        "UPDATE sync_records SET hash = ? WHERE sync_id = ?",
        row!.hash,
        syncId,
      );
      await links.update({ options: { versions: "old" } }, TEST_USER);
    });
    laptop.exec(
      "UPDATE ssh_credentials SET secret_changed_at = '2026-02-02' WHERE sync_id = ?",
      syncId,
    );

    await laptop.sync();

    expect(await conflictsOf(laptop)).toEqual([]);
    expect(
      (await wireOf(sides, laptop)).get("sshCredentials")?.get(syncId),
    ).toMatchObject({ name: "renamed", secretChangedAt: "2026-01-01" });
  });

  it("a record does not count as edited for getting a new column", async () => {
    await addHost(server);
    await laptop.sync();
    const before = server.rows("SELECT sync_id, seq FROM sync_records");
    server.exec("UPDATE ssh_data SET careful = 0, color = NULL");
    await laptop.sync(true);
    expect(server.rows("SELECT sync_id, seq FROM sync_records")).toEqual(
      before,
    );
  });
});

describe("a server restored from a backup", () => {
  it("does not take away what desktops got after the backup", async () => {
    const syncId = await addHost(server);
    const gone = await addHost(server, { name: "db", ip: "10.0.0.2" });
    await laptop.sync();
    const backup = server.sqlite.serialize();
    await edit(server, syncId, { name: "web 2" });
    const late = await addHost(server, { name: "late", ip: "10.0.0.3" });
    await laptop.sync();
    expect(await hostOn(laptop, late)).toBeDefined();
    advance(3_600_000);

    sides.restoreServer(backup);
    await edit(laptop, gone, { name: "db 2" });
    await laptop.sync();
    await laptop.sync();

    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "web" });
    expect(await hostOn(server, gone)).toMatchObject({ name: "db 2" });
    const kept = (await conflictsOf(laptop)).map(({ name }) => name);
    expect(kept.toSorted()).toEqual(["late", "web 2"]);
  });

  it("does not mix up a new edit with one from before", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    const backup = server.sqlite.serialize();
    await edit(server, syncId, { name: "before" });
    await laptop.sync();
    advance(3_600_000);
    sides.restoreServer(backup);
    await edit(server, syncId, { name: "after" });

    await laptop.sync();

    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "after" });
    expect(await conflictsOf(laptop)).toMatchObject([{ name: "before" }]);
  });

  it("keeps the newer version of a host deleted here before it came back", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    const backup = server.sqlite.serialize();
    await edit(server, syncId, { name: "after the backup" });
    await laptop.sync();
    advance(3_600_000);
    sides.restoreServer(backup);
    await laptop.run(() =>
      sides.modules.deleteHost.deleteOwnedHost(
        TEST_USER,
        idOf(laptop, syncId),
        { mode: "trash" },
      ),
    );
    await laptop.sync();
    await laptop.sync();

    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "web" });
    expect(await conflictsOf(laptop)).toMatchObject([
      { name: "after the backup" },
    ]);
  });
});

describe("a server back from a backup and a device's trash", () => {
  const editLogin = async (syncId: string, change: Raw) => {
    advance(60_000);
    await laptop.run(() =>
      sides.modules.factory
        .createCurrentCredentialRepository()
        .updateEncryptedForUser(
          TEST_USER,
          idOf(laptop, syncId, "ssh_credentials"),
          change as never,
        ),
    );
  };

  it("keeps a newer login that only the trash still had", async () => {
    const syncId = await addCredential(server);
    await laptop.sync();
    const backup = server.sqlite.serialize();
    await editLogin(syncId, { name: "newer", password: "newer" });
    await laptop.sync();
    advance(60_000);
    await laptop.run(() =>
      sides.modules.deleteCredential.deleteOwnedCredential(
        TEST_USER,
        idOf(laptop, syncId, "ssh_credentials"),
        { mode: "trash" },
      ),
    );
    await laptop.sync();
    advance(3_600_000);

    sides.restoreServer(backup);
    await laptop.sync();
    await laptop.sync();

    expect(await conflictsOf(laptop)).toMatchObject([
      { name: "newer", password: "newer" },
    ]);
  });

  it("keeps a newer host that only the trash still had", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    const backup = server.sqlite.serialize();
    await edit(laptop, syncId, { name: "newer" });
    await laptop.sync();
    await laptop.run(() =>
      sides.modules.deleteHost.deleteOwnedHost(
        TEST_USER,
        idOf(laptop, syncId),
        { mode: "trash" },
      ),
    );
    await laptop.sync();
    advance(3_600_000);

    sides.restoreServer(backup);
    await laptop.sync();
    await laptop.sync();

    expect(await conflictsOf(laptop)).toMatchObject([{ name: "newer" }]);
  });
});

describe("links to records", () => {
  it("a credential that stays off this device stays on the server's host", async () => {
    const credential = await addCredential(server);
    const syncId = await addHost(server, {
      authType: "credential",
      password: null,
      credentialId: idOf(server, credential, "ssh_credentials"),
    });
    await laptop.run(() =>
      laptop.host.links.update(
        { disabledTypes: ["sshCredentials"] },
        TEST_USER,
      ),
    );
    await laptop.sync();
    await edit(laptop, syncId, { name: "web 2" });
    await laptop.sync();

    expect(await hostOn(server, syncId)).toMatchObject({
      name: "web 2",
      credentialSyncId: credential,
    });

    // Switched on later, the link comes back here too.
    await laptop.run(() =>
      laptop.host.links.update({ disabledTypes: [] }, TEST_USER),
    );
    await laptop.sync();
    expect(await hostOn(laptop, syncId)).toMatchObject({
      credentialSyncId: credential,
    });
  });
});

describe("edits on two sides", () => {
  it("keeps each version that lost, sealed", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    for (const round of [1, 2]) {
      await edit(laptop, syncId, { password: `mine ${round}` });
      await edit(server, syncId, { name: `web ${round}` });
      await laptop.sync();
    }
    expect((await conflictsOf(laptop)).map((row) => row.password)).toEqual([
      "mine 1",
      "mine 2",
    ]);
    expect(
      JSON.stringify(laptop.rows("SELECT local_row FROM sync_conflicts")),
    ).not.toContain("mine");
  });

  it("is no conflict when the push arrived and only its answer was lost", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    await edit(laptop, syncId, { name: "web 2" });
    await loseThePushAnswer();
    expect(await hostOn(server, syncId)).toMatchObject({ name: "web 2" });
    await laptop.sync();
    await laptop.sync();
    expect(await conflictsOf(laptop)).toEqual([]);
  });

  it("an edit made after the answer to a new host was lost is kept", async () => {
    await laptop.sync();
    const syncId = await addHost(laptop);
    await loseThePushAnswer();
    await edit(laptop, syncId, { port: 2222 });
    await laptop.sync();
    expect(await hostOn(server, syncId)).toMatchObject({ port: 22 });
    expect(await conflictsOf(laptop)).toMatchObject([{ port: 2222 }]);
  });

  it("an edit on a host deleted before it went out is kept when it comes back", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    laptop.network.offline = true;
    await edit(laptop, syncId, { notes: "do not lose me" });
    await laptop.run(() =>
      sides.modules.deleteHost.deleteOwnedHost(
        TEST_USER,
        idOf(laptop, syncId),
        { mode: "trash" },
      ),
    );
    await edit(server, syncId, { name: "web 2" });
    laptop.network.offline = false;
    await laptop.sync();
    await laptop.sync();
    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "web 2" });
    expect(await conflictsOf(laptop)).toMatchObject([
      { notes: "do not lose me" },
    ]);
  });

  it("folders of the same name become one", async () => {
    const color = (side: Side, value: string) =>
      side.run(() =>
        sides.modules.factory
          .createCurrentHostFolderRepository()
          .upsertMetadata(TEST_USER, "lab", value, "server"),
      );
    await laptop.sync();
    laptop.network.offline = true;
    await color(laptop, "#111111");
    await color(server, "#222222");
    laptop.network.offline = false;
    await laptop.sync();
    await laptop.sync();
    await laptop.sync();
    for (const side of [server, laptop]) {
      expect(
        side.rows(
          "SELECT name FROM ssh_folders WHERE user_id = ? AND name = 'lab'",
          TEST_USER,
        ),
      ).toHaveLength(1);
    }
  });
});

describe("a first sync", () => {
  it("keeps this device's version of a host the server has too", async () => {
    const syncId = await addHost(server, { notes: "from the server" });
    await addHost(laptop, { notes: "from the laptop" });
    await laptop.sync();
    const hosts = (await wireOf(sides, laptop)).get("hosts")!;
    expect([...hosts.keys()]).toEqual([syncId]);
    expect(hosts.get(syncId)).toMatchObject({ notes: "from the server" });
    expect(await conflictsOf(laptop)).toMatchObject([
      { notes: "from the laptop" },
    ]);
  });

  it("never lets a shared host take over the user's own", async () => {
    const syncId = await addHost(server);
    server.exec(
      "UPDATE ssh_data SET user_id = ? WHERE sync_id = ?",
      ALICE,
      syncId,
    );
    const [shared] = server.rows(
      "SELECT id FROM ssh_data WHERE sync_id = ?",
      syncId,
    );
    const own = await addHost(laptop);
    await server.run(() =>
      sides.modules.factory
        .createCurrentRbacAccessRepository()
        .upsertHostAccess({
          hostId: Number(shared.id),
          targetType: "user",
          targetUserId: TEST_USER,
          grantedBy: ALICE,
          permissionLevel: "connect",
          expiresAt: null,
        }),
    );
    await laptop.sync();
    expect(await hostOn(laptop, own)).toMatchObject({ password: "first" });
    expect(await hostOn(server, own)).toBeDefined();
    expect(
      laptop.rows("SELECT id FROM ssh_data WHERE shared_source IS NOT NULL"),
    ).toHaveLength(1);
  });

  it("drops the login of a shared host once the share no longer has it", async () => {
    const login = { shareSshAuth: true, enableSsh: true };
    const syncId = await addHost(server, login, ALICE);
    const [host] = server.rows(
      "SELECT id FROM ssh_data WHERE sync_id = ?",
      syncId,
    );
    const share = (permissionLevel: "manage" | "view") =>
      server.run(() =>
        sides.modules.shares.grantHostShares({
          hostId: Number(host.id),
          ownerId: ALICE,
          grantedBy: ALICE,
          targets: [{ type: "user", id: TEST_USER }],
          permissionLevel,
          expiresAt: null,
          snapshotFailedOperation: "test",
        }),
      );
    const onLaptop = () =>
      laptop.rows("SELECT name, username, password FROM ssh_data");

    await share("manage");
    await laptop.sync();
    expect(onLaptop()).toEqual([
      { name: "web", username: "root", password: expect.any(String) },
    ]);
    expect(onLaptop()[0].password).not.toBe("first");

    await share("view");
    await laptop.sync();
    expect(onLaptop()).toMatchObject([{ name: "web", password: null }]);
  });

  it("writes nothing any more once it was stopped", async () => {
    await addHost(server);
    const pass = laptop.sync();
    await laptop.run(() => laptop.engine.stop());
    await pass;
    const rows = laptop.rows("SELECT id FROM ssh_data").length;
    await laptop.sync();
    expect(laptop.rows("SELECT id FROM ssh_data")).toHaveLength(rows);
    expect((await laptop.link())?.knownTypes).toEqual([]);
  });
});

describe("a host kept on this device only", () => {
  it("leaves the server also when the server changed it meanwhile", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    laptop.network.offline = true;
    await edit(laptop, syncId, { localOnly: true, notes: "only here" });
    await edit(server, syncId, { name: "web 2" });
    laptop.network.offline = false;
    await laptop.sync();
    await laptop.sync();
    expect(await hostOn(server, syncId)).toBeUndefined();
    expect(
      laptop.rows("SELECT name, notes, local_only FROM ssh_data"),
    ).toMatchObject([{ name: "web", notes: "only here", local_only: 1 }]);
  });

  it("does not replace newer edits once it syncs again", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    laptop.network.offline = true;
    await edit(laptop, syncId, { localOnly: true, notes: "only here" });
    await edit(server, syncId, { name: "web 2" });
    laptop.network.offline = false;
    await laptop.sync();
    await edit(laptop, syncId, { localOnly: false });
    await laptop.sync();
    await laptop.sync();
    expect(await hostOn(server, syncId)).toMatchObject({ name: "web 2" });
    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "web 2" });
    expect(await conflictsOf(laptop)).toMatchObject([{ notes: "only here" }]);
  });

  it("takes back an earlier version from its conflict", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    await edit(laptop, syncId, { notes: "mine" });
    await edit(server, syncId, { notes: "theirs" });
    await laptop.sync();
    await edit(laptop, syncId, { localOnly: true });
    const [mine] = await conflictsOf(laptop);
    await laptop.run(() =>
      laptop.host.keepMine("hosts", TEST_USER, { ...mine, syncId }),
    );
    await laptop.sync();
    expect(laptop.rows("SELECT notes, local_only FROM ssh_data")).toEqual([
      { notes: "mine", local_only: 1 },
    ]);
    expect(await hostOn(server, syncId)).toBeUndefined();
  });

  it("stays when another device deletes it for good", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    laptop.network.offline = true;
    await edit(laptop, syncId, { localOnly: true });
    await server.run(() =>
      sides.modules.deleteHost.deleteOwnedHost(
        TEST_USER,
        idOf(server, syncId),
        { mode: "forGood" },
      ),
    );
    laptop.network.offline = false;
    await laptop.sync();
    await laptop.sync();
    expect(laptop.rows("SELECT name FROM ssh_data")).toEqual([{ name: "web" }]);
  });

  it("syncs again when it was deleted here and restored on the server", async () => {
    const syncId = await addHost(server);
    await laptop.sync();
    await edit(laptop, syncId, { localOnly: true, notes: "only here" });
    await laptop.sync();
    const [item] = await server.run(() =>
      sides.modules.trash.listTrash(TEST_USER, ["host"]),
    );
    await server.run(() =>
      sides.modules.trash.restoreFromTrash(TEST_USER, item.id, ["host"]),
    );
    await laptop.run(() =>
      sides.modules.deleteHost.deleteOwnedHost(
        TEST_USER,
        idOf(laptop, syncId),
        { mode: "trash" },
      ),
    );
    await laptop.sync();
    await laptop.sync();
    expect(await hostOn(laptop, syncId)).toMatchObject({ name: "web" });
    expect(await hostOn(server, syncId)).toMatchObject({ notes: null });
    expect(await conflictsOf(laptop)).toMatchObject([{ notes: "only here" }]);
  });
});

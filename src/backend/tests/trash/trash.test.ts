import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  ALICE,
  dump,
  openWorld,
  TEST_USER,
  WEB_01,
  WEB_01_SYNC_ID,
  type World,
} from "./trash-world.js";

/** Deletes and restores on a real 26.12 database. */

let world: World;
let trash: typeof import("../../trash/trash.js");
let hosts: typeof import("../../hosts/delete-host.js");
let credentials: typeof import("../../hosts/delete-credential.js");
let folders: typeof import("../../hosts/delete-folder.js");

beforeAll(async () => {
  world = await openWorld();
  trash = await import("../../trash/trash.js");
  hosts = await import("../../hosts/delete-host.js");
  credentials = await import("../../hosts/delete-credential.js");
  folders = await import("../../hosts/delete-folder.js");
}, 60_000);

afterAll(() => world?.close());

// Each test starts from the same rows.
beforeEach(() => world.sqlite.exec("SAVEPOINT test"));
const undoTest = () => world.sqlite.exec("ROLLBACK TO test; RELEASE test");

const run = (name: string, work: () => Promise<void>) =>
  it(name, async () => {
    try {
      await work();
    } finally {
      undoTest();
    }
  });

const restoreHost = (id: number) =>
  trash.restoreFromTrash(TEST_USER, id, ["host", "folder"]);

/** A login, a note, a chat worth of plugin rows: what a used host has. */
function fillHost() {
  world.sqlite.exec(`
    UPDATE ssh_data SET notes = 'marker-note', tags = 'marker-tag', parent_host_id = 1, share_ssh_auth = 1 WHERE id = ${WEB_01};
    INSERT INTO plugin_settings (plugin_id, scope, scope_id, key, value, updated_at)
      VALUES ((SELECT id FROM plugins LIMIT 1), 'host', '${WEB_01}', 'marker-key', '"marker-value"', '2026-01-01');
    UPDATE ssh_data SET parent_host_id = ${WEB_01} WHERE id = 3;
  `);
}

describe("a deleted host", () => {
  run("comes back complete with Undo", async () => {
    fillHost();
    const { SharedHostSecretsManager } =
      await import("../../rbac/shared-host-secrets-manager.js");
    await SharedHostSecretsManager.getInstance().resyncHost(WEB_01);
    const { resolveHostById } = await import("../../hosts/host-resolver.js");
    const own = await resolveHostById(WEB_01, TEST_USER);
    const shared = await resolveHostById(WEB_01, ALICE);
    expect(own?.password).toBeTruthy();
    expect(shared?.password).toBe(own?.password);
    const before = dump(world);
    expect(
      before.host_access.filter(
        (row) => (row as { host_id: number }).host_id === WEB_01,
      ),
    ).toHaveLength(1);

    const deleted = await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    expect(deleted?.trashId).toEqual(expect.any(Number));
    expect(world.rows("SELECT id FROM ssh_data WHERE id = ?", WEB_01)).toEqual(
      [],
    );
    expect(
      world.rows("SELECT id FROM p_tunnels_ssh WHERE host_id = ?", WEB_01),
    ).toEqual([]);

    const result = await restoreHost(deleted!.trashId!);
    expect(result).toMatchObject({ kind: "host", recordId: WEB_01, notes: [] });

    const after = dump(world);
    const history = new Set([
      "recent_activity",
      "p_command_history",
      "ssh_credential_usage",
      "user_open_tabs",
      // Sealed again for the person it is shared with.
      "shared_host_secrets",
      "settings",
    ]);
    for (const [table, rows] of Object.entries(before)) {
      if (history.has(table)) continue;
      const sorted = (list: unknown[]) =>
        list.map((row) => JSON.stringify(row)).sort();
      expect(sorted(after[table]), table).toEqual(sorted(rows));
    }
    expect(after.shared_host_secrets).toHaveLength(
      before.shared_host_secrets.length,
    );
    expect(world.sqlite.pragma("foreign_key_check")).toEqual([]);
    expect(world.rows("SELECT * FROM trash_items")).toEqual([]);

    expect(await resolveHostById(WEB_01, TEST_USER)).toEqual(own);
    expect(await resolveHostById(WEB_01, ALICE)).toEqual(shared);
  });

  run("can not be seen, resolved or counted by anything", async () => {
    fillHost();
    const reads = await hostReads();
    const seen = async () => {
      const out: Record<string, boolean> = {};
      for (const [name, read] of Object.entries(reads)) {
        const answer = JSON.stringify(await read()) ?? "";
        out[name] = MARKS.some((mark) => answer.includes(mark));
      }
      return out;
    };
    const alive = await seen();
    // Proof that the marks find it while it is there.
    expect(Object.entries(alive).filter(([, found]) => !found)).toEqual([]);

    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    const gone = await seen();
    expect(Object.entries(gone).filter(([, found]) => found)).toEqual([]);

    // Nor is it left in any other table, whatever reads that.
    for (const [table, rows] of Object.entries(dump(world))) {
      const text = JSON.stringify(rows);
      for (const mark of MARKS) {
        expect(text.includes(mark), `${mark} in ${table}`).toBe(false);
      }
    }
  });

  run("does not take its name to another user's trash", async () => {
    const deleted = await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    expect(await trash.listTrash(ALICE, ["host", "folder"])).toEqual([]);
    expect(
      await trash.restoreFromTrash(ALICE, deleted!.trashId!, ["host"]),
    ).toBeNull();
    expect(
      await trash.purgeTrash(ALICE, ["host"], [deleted!.trashId!]),
    ).toEqual([]);
    const [entry] = await trash.listTrash(TEST_USER, ["host", "folder"]);
    expect(entry).toMatchObject({
      kind: "host",
      name: "web-01.prod",
      folder: "Production/Web",
    });
    expect(Object.keys(entry)).not.toContain("payload");
  });

  run("says what could not come back", async () => {
    fillHost();
    const deleted = await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    await hosts.deleteOwnedHost(TEST_USER, 1, { mode: "forGood" });
    await hosts.deleteOwnedHost(TEST_USER, 3, { mode: "forGood" });
    world.sqlite.prepare("DELETE FROM users WHERE id = ?").run(ALICE);

    const result = await restoreHost(deleted!.trashId!);
    expect(new Set(result?.notes)).toEqual(
      new Set(["parent", "jump", "shares", "folder"]),
    );
    expect(
      world.rows(
        "SELECT parent_host_id AS parent FROM ssh_data WHERE id = ?",
        WEB_01,
      ),
    ).toEqual([{ parent: null }]);
    expect(
      world.rows("SELECT id FROM host_access WHERE host_id = ?", WEB_01),
    ).toEqual([]);
    expect(world.sqlite.pragma("foreign_key_check")).toEqual([]);
  });

  run("falls back to a password login without its credential", async () => {
    const deleted = await hosts.deleteOwnedHost(TEST_USER, 5);
    await credentials.deleteOwnedCredential(TEST_USER, 3, { mode: "forGood" });
    const result = await restoreHost(deleted!.trashId!);
    expect(result?.notes).toContain("credential");
    expect(
      world.rows("SELECT auth_type, credential_id FROM ssh_data WHERE id = 5"),
    ).toEqual([{ auth_type: "password", credential_id: null }]);
  });

  run("is gone at once when asked, or when the trash is off", async () => {
    expect(
      (await hosts.deleteOwnedHost(TEST_USER, WEB_01, { mode: "forGood" }))
        ?.trashId,
    ).toBeNull();
    expect(await trash.listTrash(TEST_USER, ["host"])).toEqual([]);
    const { createCurrentSettingsRepository } =
      await import("../../database/repositories/factory.js");
    await createCurrentSettingsRepository().set("trash_days", "0");
    try {
      expect(trash.trashDays()).toBe(0);
      expect((await hosts.deleteOwnedHost(TEST_USER, 3))?.trashId).toBeNull();
    } finally {
      await createCurrentSettingsRepository().set("trash_days", "30");
    }
    // What stays says only which record it was.
    const left = world.rows("SELECT * FROM trash_items");
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      state: "purge",
      sync_id: WEB_01_SYNC_ID,
      name: "",
      payload: null,
    });
  });

  run("does not come back over a host that took its id", async () => {
    const deleted = await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    world.sqlite.exec(
      `INSERT INTO ssh_data (id, user_id, ip, port, username, auth_type) VALUES (${WEB_01}, '${ALICE}', '10.9.9.9', 22, 'x', 'none')`,
    );
    await expect(restoreHost(deleted!.trashId!)).rejects.toMatchObject({
      code: "id_taken",
    });
    expect(await trash.listTrash(TEST_USER, ["host"])).toHaveLength(1);
  });

  run("runs out after the days the admin set", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    const day = 86_400_000;
    expect(await trash.expireTrash(Date.now() + 29 * day)).toEqual([]);
    const [expired] = await trash.expireTrash(Date.now() + 31 * day);
    expect(expired).toMatchObject({ kind: "host", name: "web-01.prod" });
    expect(await trash.listTrash(TEST_USER, ["host"])).toEqual([]);
  });

  run("is gone for good with the account", async () => {
    await hosts.deleteOwnedHost(TEST_USER, WEB_01);
    const { deleteUserAndRelatedData } =
      await import("../../users/delete-user-data.js");
    await deleteUserAndRelatedData(TEST_USER);
    expect(world.rows("SELECT * FROM trash_items")).toEqual([]);
  });
});

describe("a deleted credential", () => {
  run("gives the hosts that used it their login back", async () => {
    const { resolveHostById } = await import("../../hosts/host-resolver.js");
    const before = await resolveHostById(5, TEST_USER);
    const deleted = await credentials.deleteOwnedCredential(TEST_USER, 3);
    expect(deleted?.trashId).toEqual(expect.any(Number));
    expect(world.rows("SELECT id FROM ssh_credentials WHERE id = 3")).toEqual(
      [],
    );
    expect(
      (await resolveHostById(5, TEST_USER))?.credentialId ?? null,
    ).toBeNull();
    // The hosts page does not hand out what the credentials page holds.
    expect(await restoreHost(deleted!.trashId!)).toBeNull();

    const result = await trash.restoreFromTrash(TEST_USER, deleted!.trashId!, [
      "credential",
    ]);
    expect(result).toMatchObject({ kind: "credential", notes: [] });
    const after = await resolveHostById(5, TEST_USER);
    expect(after?.credentialId).toBe(3);
    expect(after?.authType).toBe(before?.authType);
    expect(after?.password).toBe(before?.password);
    expect(after?.key).toBe(before?.key);
  });

  run("leaves a host alone that got another login since", async () => {
    const deleted = await credentials.deleteOwnedCredential(TEST_USER, 3);
    world.sqlite.exec(
      "UPDATE ssh_data SET auth_type = 'credential', credential_id = 2 WHERE id = 5",
    );
    await trash.restoreFromTrash(TEST_USER, deleted!.trashId!, ["credential"]);
    expect(
      world.rows("SELECT credential_id AS id FROM ssh_data WHERE id = 5"),
    ).toEqual([{ id: 2 }]);
  });

  run("is in no credential read", async () => {
    const { createCurrentCredentialRepository } =
      await import("../../database/repositories/factory.js");
    const { findUsableCredential, canRevealCredential } =
      await import("../../hosts/usable-credential.js");
    const repository = createCurrentCredentialRepository();
    const [{ name }] = world.rows(
      "SELECT name FROM ssh_credentials WHERE id = 3",
    );
    const reads = async () => ({
      list: (await repository.listDecryptedByUserId(TEST_USER)).some(
        (row) => row.id === 3,
      ),
      byId: (await repository.findById(3)) !== null,
      own: (await repository.findDecryptedByIdForUser(TEST_USER, 3)) !== null,
      usable: (await findUsableCredential(3, TEST_USER)) !== null,
      reveal: await canRevealCredential(3, TEST_USER),
      sync: JSON.stringify(await syncRows("sshCredentials")).includes(
        String(name),
      ),
    });
    expect(Object.values(await reads())).toEqual(Array(6).fill(true));
    await credentials.deleteOwnedCredential(TEST_USER, 3);
    expect(Object.values(await reads())).toEqual(Array(6).fill(false));
  });
});

describe("a deleted folder", () => {
  /** The app's own separator, which the old fixture does not use. */
  function makeFolder() {
    fillHost();
    world.sqlite.exec("DELETE FROM folder_access");
    world.sqlite.exec(`
      UPDATE ssh_data SET folder = 'Production' WHERE id = 1;
      UPDATE ssh_data SET folder = 'Production / Web' WHERE id IN (2, 3);
      INSERT INTO ssh_folders (user_id, name, color, sync_id) VALUES
        ('${TEST_USER}', 'Production', 'red', 'folder-a'),
        ('${TEST_USER}', 'Production / Web', 'blue', 'folder-b');
    `);
  }

  run("comes back as a whole", async () => {
    makeFolder();
    const state = () =>
      world.rows(
        "SELECT id, name, folder, parent_host_id, jump_hosts, password FROM ssh_data ORDER BY id",
      );
    const looks = () =>
      world.rows("SELECT id, name, color FROM ssh_folders ORDER BY id");
    const before = [state(), looks()];
    const { deletedCount, trashId } = await folders.deleteFolderWithHosts(
      TEST_USER,
      "Production",
    );
    expect(deletedCount).toBe(3);
    expect(looks()).toEqual([]);
    const listed = await trash.listTrash(TEST_USER, ["host", "folder"]);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: trashId,
      kind: "folder",
      name: "Production",
      hosts: 3,
    });

    const result = await restoreHost(trashId!);
    expect(result?.notes).toEqual([]);
    expect(result?.hosts.sort()).toEqual([1, 2, 3]);
    expect([state(), looks()]).toEqual(before);
    expect(world.rows("SELECT * FROM trash_items")).toEqual([]);
  });

  run("says which hosts went, like deleting them one by one", async () => {
    makeFolder();
    const { pluginEvents, TOPICS } = await import("../../plugins/events.js");
    const seen: unknown[] = [];
    const off = [TOPICS.internalEvent, TOPICS.hostDeleted].map((topic) =>
      pluginEvents.on(topic, (payload) => void seen.push(payload)),
    );
    await folders.deleteFolderWithHosts(TEST_USER, "Production / Web");
    off.forEach((stop) => stop());
    expect(seen).toHaveLength(4);
    expect(seen).toContainEqual({ hostId: 3, userId: TEST_USER });
    expect(seen).toContainEqual({
      event: "host_deleted",
      userId: TEST_USER,
      hostId: 3,
      details: { name: expect.any(String) },
    });
  });

  run("comes back when one of its hosts lives again already", async () => {
    makeFolder();
    const [{ sync_id: syncId }] = world.rows(
      "SELECT sync_id FROM ssh_data WHERE id = 2",
    );
    const { trashId } = await folders.deleteFolderWithHosts(
      TEST_USER,
      "Production / Web",
    );
    world.sqlite.exec(
      `INSERT INTO ssh_data (user_id, name, ip, port, username, sync_id, auth_type) VALUES ('${TEST_USER}', 'newer', '10.0.0.9', 22, 'root', '${syncId}', 'none')`,
    );
    const restored = await restoreHost(trashId!);
    expect(restored?.hosts).toEqual([3]);
    expect(
      world.rows("SELECT name FROM ssh_data WHERE sync_id = ?", syncId),
    ).toEqual([{ name: "newer" }]);
    // The older version is still there to look at.
    expect(await trash.listTrash(TEST_USER, ["host", "folder"])).toMatchObject([
      { kind: "host" },
    ]);
  });

  run(
    "comes back when a folder in it lives again under a new name",
    async () => {
      makeFolder();
      const { trashId } = await folders.deleteFolderWithHosts(
        TEST_USER,
        "Production",
      );
      world.sqlite.exec(
        `INSERT INTO ssh_folders (user_id, name, color, sync_id) VALUES ('${TEST_USER}', 'Renamed', 'green', 'folder-b')`,
      );
      expect((await restoreHost(trashId!))?.hosts).toHaveLength(3);
      expect(world.rows("SELECT name FROM ssh_folders ORDER BY name")).toEqual([
        { name: "Production" },
        { name: "Renamed" },
      ]);
    },
  );

  run("joins a folder of that name made since", async () => {
    makeFolder();
    const { trashId } = await folders.deleteFolderWithHosts(
      TEST_USER,
      "Production / Web",
    );
    world.sqlite.exec(
      `INSERT INTO ssh_folders (user_id, name, color) VALUES ('${TEST_USER}', 'Production / Web', 'green')`,
    );
    await restoreHost(trashId!);
    expect(
      world.rows(
        "SELECT color FROM ssh_folders WHERE name = 'Production / Web'",
      ),
    ).toEqual([{ color: "green" }]);
    expect(
      world.rows(
        "SELECT id FROM ssh_data WHERE folder = 'Production / Web' ORDER BY id",
      ),
    ).toEqual([{ id: 2 }, { id: 3 }]);
  });

  run("takes its shares along and brings them back", async () => {
    makeFolder();
    const shares = () =>
      world.rows("SELECT * FROM folder_access ORDER BY folder");
    for (const folder of ["Production", "Production / Web", "Productions"]) {
      world.sqlite
        .prepare(
          "INSERT INTO folder_access (owner_user_id, folder, user_id, granted_by) VALUES (?, ?, ?, ?)",
        )
        .run(TEST_USER, folder, ALICE, TEST_USER);
    }
    const before = shares();
    const { trashId } = await folders.deleteFolderWithHosts(
      TEST_USER,
      "Production",
    );
    expect(shares()).toMatchObject([{ folder: "Productions" }]);
    const result = await restoreHost(trashId!);
    expect(result?.notes).toEqual([]);
    expect(shares()).toEqual(before);
  });

  run("drops the shares of one folder a desktop deletes", async () => {
    makeFolder();
    world.sqlite
      .prepare(
        "INSERT INTO folder_access (owner_user_id, folder, user_id, granted_by) VALUES (?, 'Production', ?, ?)",
      )
      .run(TEST_USER, ALICE, TEST_USER);
    await folders.deleteFolderRow(TEST_USER, "Production");
    expect(world.rows("SELECT * FROM folder_access")).toEqual([]);
  });

  run("takes the settings features keep for its hosts along", async () => {
    makeFolder();
    await folders.deleteFolderWithHosts(TEST_USER, "Production", {
      mode: "forGood",
    });
    expect(
      world.rows(
        "SELECT * FROM plugin_settings WHERE scope = 'host' AND scope_id = ?",
        String(WEB_01),
      ),
    ).toEqual([]);
  });
});

const MARKS = [
  "web-01.prod",
  "marker-note",
  "marker-tag",
  "marker-value",
  WEB_01_SYNC_ID,
];

const syncRows = async (entity: string) => {
  const { loadWireRows } = await import("../../sync/store.js");
  const { getEntity } = await import("../../plugins/sync-registry.js");
  const { rows } = await loadWireRows(getEntity(entity)!, TEST_USER, {
    resolveSyncId: async () => null,
  } as never);
  return [...rows.values()];
};

/** Every function that lists or resolves hosts, by name. */
async function hostReads(): Promise<Record<string, () => Promise<unknown>>> {
  const factory = await import("../../database/repositories/factory.js");
  const resolver = await import("../../hosts/host-resolver.js");
  const reads = await import("../../hosts/host-reads.js");
  const visible = await import("../../hosts/visible-hosts.js");
  const { runAsActor } = await import("../../plugins/actor.js");
  const resolution = factory.createCurrentHostResolutionRepository();
  const repository = factory.createCurrentHostRepository();
  const access = factory.createCurrentRbacAccessRepository();
  const actor = <T>(work: () => Promise<T>) =>
    runAsActor(TEST_USER, "request", work);
  // For the answers that are only a yes, an id or a count.
  const mark = (found: unknown) => (found ? WEB_01_SYNC_ID : null);

  const walked: Record<string, () => Promise<unknown>> = {
    findHostById: () => resolution.findHostById(WEB_01, TEST_USER),
    findHostIdBySyncId: async () =>
      mark(await resolution.findHostIdBySyncId(WEB_01_SYNC_ID)),
    findHostByIdForUser: () =>
      resolution.findHostByIdForUser(WEB_01, TEST_USER),
    findHostIdBySyncIdForUser: async () =>
      mark(
        await resolution.findHostIdBySyncIdForUser(WEB_01_SYNC_ID, TEST_USER),
      ),
    findHostUpdateState: async () =>
      mark(await resolution.findHostUpdateState(WEB_01)),
    listOwnHostParentLinks: async () =>
      mark(
        (await resolution.listOwnHostParentLinks(TEST_USER)).some(
          (row) => row.id === WEB_01 || row.parentHostId === WEB_01,
        ),
      ),
    findHostsByUserId: () => resolution.findHostsByUserId(TEST_USER),
    listHostRowsForAccessList: async () =>
      resolution.listHostRowsForAccessList(
        ALICE,
        await access.listVisibleHostAccessEntries(
          ALICE,
          [],
          new Date().toISOString(),
        ),
      ),
    findHostOrigin: () => resolution.findHostOrigin(WEB_01),
    findHostPlacement: () => resolution.findHostPlacement(WEB_01),
    findHostOwnerId: async () => mark(await resolution.findHostOwnerId(WEB_01)),
    listHostsByIds: async () =>
      (await resolution.listHostsByIds([WEB_01])).get(WEB_01) ?? null,
    listHostPlacements: () => resolution.listHostPlacements([WEB_01]),
    listHostOwners: async () =>
      mark((await resolution.listHostOwners([WEB_01])).get(WEB_01)),
    listHostSyncIds: async () =>
      mark((await resolution.listHostSyncIds([WEB_01])).get(WEB_01)),
    listHostIdsBySyncIds: async () =>
      mark((await resolution.listHostIdsBySyncIds([WEB_01_SYNC_ID])).size),
    listOwnedHostIds: async () =>
      mark((await resolution.listOwnedHostIds(TEST_USER)).has(WEB_01)),
    isHostOwnedByUser: async () =>
      mark(await resolution.isHostOwnedByUser(WEB_01, TEST_USER)),
    listStatusTargets: async () =>
      mark(
        (await resolution.listStatusTargets({})).some(
          (row) => row.id === WEB_01,
        ),
      ),
    findHostKeyVerificationData: async () =>
      mark(await resolution.findHostKeyVerificationData(WEB_01)),
    "HostRepository.findById": () => repository.findById(WEB_01),
    "HostRepository.findByIdForUser": () =>
      repository.findByIdForUser(TEST_USER, WEB_01),
    "HostRepository.listByUserId": () => repository.listByUserId(TEST_USER),
    "HostRepository.listDecryptedByUserId": () =>
      repository.listDecryptedByUserId(TEST_USER),
    "HostRepository.listBulkUpdateState": async () =>
      mark((await repository.listBulkUpdateState(TEST_USER, [WEB_01])).length),
    listHostsInFolder: async () =>
      mark(
        (
          await factory
            .createCurrentHostFolderRepository()
            .listHostsInFolder(TEST_USER, "Production/Web")
        ).some((row) => row.id === WEB_01),
      ),
    resolveHostById: () => resolver.resolveHostById(WEB_01, TEST_USER),
    "resolveHostById for a recipient": () =>
      resolver.resolveHostById(WEB_01, ALICE),
    resolveHostBySyncId: () =>
      resolver.resolveHostBySyncId(WEB_01_SYNC_ID, TEST_USER),
    resolveHostOrigin: async () =>
      resolver.resolveHostOrigin(WEB_01, TEST_USER).catch(() => null),
    listHostsForUser: () => reads.listHostsForUser(TEST_USER),
    "listHostsForUser for a recipient": () => reads.listHostsForUser(ALICE),
    readHostForUser: () =>
      reads.readHostForUser(TEST_USER, String(WEB_01)).catch(() => null),
    "ctx.hosts.list": () => actor(() => visible.listVisibleHosts()),
    "ctx.hosts.get": () => actor(() => visible.getVisibleHost(WEB_01)),
    "ctx.hosts.checkAccess": async () =>
      mark(
        // Not as an admin, who gets a yes for any number.
        (
          await runAsActor(ALICE, "request", () =>
            visible.checkHostAccess(WEB_01, "connect"),
          )
        ).hasAccess,
      ),
    "ctx.hosts.probeTargets": async () =>
      mark(
        (await actor(() => visible.visibleProbeTargets())).some(
          (target) => Number(target.id) === WEB_01,
        ),
      ),
    "sync hosts": () => syncRows("hosts"),
    "data export": () =>
      factory
        .createCurrentUserDataExportRepository()
        .listHostsByUserId(TEST_USER),
  };

  // A new read must be added above before it can be forgotten.
  const names = new Set(Object.keys(walked));
  const methods = Object.getOwnPropertyNames(
    Object.getPrototypeOf(resolution),
  ).filter(
    (name) =>
      /^(find|list|is)/.test(name) &&
      !/Credential/.test(name) &&
      !names.has(name),
  );
  expect(methods, "host reads this test does not walk").toEqual([]);
  return walked;
}

describe("the trash table", () => {
  it("is read by the trash and nothing else", () => {
    const root = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../..",
    );
    const users: string[] = [];
    for (const file of fs.readdirSync(root, { recursive: true }) as string[]) {
      if (!file.endsWith(".ts") || file.startsWith("tests/")) continue;
      const text = fs.readFileSync(path.join(root, file), "utf8");
      if (/trashItems|trash_items|TrashRepository/.test(text)) {
        users.push(file.replaceAll("\\", "/"));
      }
    }
    expect(users.sort()).toEqual([
      "database/db/schema.mysql.ts",
      "database/db/schema.pg.ts",
      "database/db/schema.ts",
      "database/db/sqlite-tables.ts",
      "database/repositories/factory.ts",
      "database/repositories/trash-repository.ts",
      "database/repositories/user-repository.ts",
      "hosts/delete-folder.ts",
      "trash/snapshot.ts",
      "trash/sync.ts",
      "trash/trash.ts",
    ]);
  });
});

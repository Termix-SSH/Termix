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

/** Several accounts on one desktop, unlinking and linking again. */

const WORKSPACES = "p_saved_workspaces_workspaces";
const SNIPPETS = "p_snippets_snippets";
const id = (n: number) =>
  `00000000-0000-4000-a000-${String(n).padStart(12, "0")}`;

let sides: Sides;
let server: Side;
let laptop: Desktop;

beforeEach(async () => {
  sides = await openSides(1);
  server = sides.server;
  for (const table of ["ssh_data", "ssh_credentials", "ssh_folders"]) {
    server.exec(`DELETE FROM ${table}`);
  }
  for (const table of [SNIPPETS, WORKSPACES]) {
    server.exec(`DELETE FROM ${table}`);
  }
  laptop = await sides.addDesktop("laptop");
});
afterEach(() => sides.close());

const addHost = (side: Side, syncId: string, values: Raw = {}) =>
  side.run(() =>
    sides.modules.factory
      .createCurrentHostRepository()
      .createEncryptedForUser(TEST_USER, {
        userId: TEST_USER,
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

function addSnippet(side: Side, syncId: string, name: string, owner: string) {
  side.exec(
    `INSERT INTO ${SNIPPETS} (user_id, name, content, sync_id) VALUES (?, ?, ?, ?)`,
    owner,
    name,
    `echo ${name}`,
    syncId,
  );
  return Number(
    side.rows(`SELECT id FROM ${SNIPPETS} WHERE sync_id = ?`, syncId)[0].id,
  );
}

function addWorkspace(side: Side, syncId: string, hostSyncId: string) {
  side.exec(
    `INSERT INTO ${WORKSPACES} (user_id, name, payload, sort_order, sync_id) VALUES (?, 'Morning', ?, 0, ?)`,
    TEST_USER,
    JSON.stringify({
      version: 2,
      tabs: [
        {
          slotId: "tab-0",
          type: "terminal",
          hostSyncId,
          hostNameSnapshot: "web",
          label: "web",
        },
      ],
      activeSlotId: "tab-0",
    }),
    syncId,
  );
}

const count = (side: Side, table: string, userId = TEST_USER) =>
  side.rows(`SELECT id FROM ${table} WHERE user_id = ?`, userId).length;

/** What the unlink and link routes do with the data. */
async function unlink(desktop: Desktop, remoteUserId: string): Promise<void> {
  await desktop.run(async () => {
    const { host } = desktop;
    await desktop.engine.stop();
    await host.replica.removeSharedCopies(TEST_USER);
    await host.claimData(TEST_USER, remoteUserId);
    await host.replica.records.deleteForUser(TEST_USER);
    await host.links.remove(TEST_USER);
  });
}
async function linkAgain(
  desktop: Desktop,
  remoteUserId: string,
): Promise<void> {
  await desktop.run(async () => {
    await desktop.host.claimData(TEST_USER, remoteUserId);
    await desktop.host.links.create({
      userId: TEST_USER,
      serverUrl: "http://server",
      sessionToken: "token",
    });
  });
  desktop.restart();
}

describe("two accounts on one desktop with the same records", () => {
  it("each has its own copy, and edits stay apart", async () => {
    await addHost(server, id(1));
    addSnippet(server, id(2), "uptime", TEST_USER);
    addWorkspace(server, id(3), id(1));
    server.exec(
      "INSERT INTO ssh_folders (user_id, name, sync_id) VALUES (?, 'lab', ?)",
      TEST_USER,
      id(4),
    );
    const second = await sides.addAccount(laptop, ALICE);

    await laptop.sync();
    await second.sync();

    const mine = await wireOf(sides, laptop);
    const theirs = await wireOf(sides, second, ALICE);
    for (const type of ["hosts", "sshFolders", "snippets", "savedWorkspaces"]) {
      expect(mine.get(type)?.size, type).toBe(1);
      const [[syncId, row]] = mine.get(type)!;
      // Each row says when it was made here.
      const same = { ...row, createdAt: expect.anything() };
      if (!("createdAt" in row)) delete (same as Raw).createdAt;
      expect(theirs.get(type)?.get(syncId), type).toEqual(same);
    }

    advance(60_000);
    laptop.exec(
      `UPDATE ${SNIPPETS} SET content = 'uptime -p' WHERE user_id = ?`,
      ALICE,
    );
    await second.sync();
    expect(server.rows(`SELECT content FROM ${SNIPPETS}`)).toEqual([
      { content: "uptime -p" },
    ]);
    await laptop.sync();
    expect(laptop.rows(`SELECT content FROM ${SNIPPETS}`)).toEqual([
      { content: "uptime -p" },
      { content: "uptime -p" },
    ]);
  });

  it("each follows the admin defaults of its own server", async () => {
    const second = await sides.addAccount(laptop, ALICE);
    const values = { "core.enableDocker": true };
    const defaults = (userId: string) =>
      laptop.run(async () => {
        const { loadDefaultsIndex, adminLevelFor } =
          await import("../../hosts/defaults/levels.js");
        const index = await loadDefaultsIndex([TEST_USER, ALICE]);
        return adminLevelFor(index, userId).size;
      });
    await second.run(async () => {
      const { writeAdminDefaults } =
        await import("../../sync/host-defaults.js");
      await writeAdminDefaults(ALICE, { syncId: "x", values });
    });
    expect(await defaults(ALICE)).toBe(1);
    expect(await defaults(TEST_USER)).toBe(0);

    await second.run(() => second.host.replica.removeSharedCopies(ALICE));
    expect(await defaults(ALICE)).toBe(0);
  });
});

describe("a snippet somebody shares", () => {
  it("stays in host settings and keybindings that name it", async () => {
    const shared = addSnippet(server, id(1), "deploy", ALICE);
    server.exec(
      "INSERT INTO p_snippets_snippet_access (snippet_id, user_id, granted_by, permission_level) VALUES (?, ?, ?, 'view')",
      shared,
      TEST_USER,
      ALICE,
    );
    await addHost(server, id(2));
    const bindings = (snippetId: number | string) =>
      JSON.stringify([
        {
          id: "one",
          keys: "ctrl+shift+d",
          action: { type: "snippets.runSnippet", snippetId: String(snippetId) },
        },
      ]);
    server.exec(
      "INSERT INTO user_preferences (user_id, custom_keybindings) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET custom_keybindings = excluded.custom_keybindings",
      TEST_USER,
      bindings(shared),
    );
    const [host] = server.rows("SELECT id FROM ssh_data");
    await server.run(async () => {
      const { importHostPluginSettings } =
        await import("../../sync/host-plugin-settings.js");
      await importHostPluginSettings(Number(host.id), {
        snippets: { startupSnippetId: id(1) },
      });
    });

    await laptop.sync();

    const [copy] = laptop.rows(
      `SELECT id FROM ${SNIPPETS} WHERE shared_source IS NOT NULL`,
    );
    expect(
      laptop.rows(
        "SELECT custom_keybindings AS it FROM user_preferences WHERE user_id = ?",
        TEST_USER,
      ),
    ).toEqual([{ it: bindings(Number(copy.id)) }]);
    const wire = (await wireOf(sides, laptop)).get("hosts")?.get(id(2));
    expect(wire?.pluginSettings).toMatchObject({
      snippets: { startupSnippetId: id(1) },
    });

    advance(60_000);
    laptop.exec("UPDATE ssh_data SET name = 'renamed'");
    laptop.exec("UPDATE user_preferences SET theme = 'light'");
    await laptop.sync();
    expect(
      server.rows(
        "SELECT custom_keybindings AS it, theme FROM user_preferences WHERE user_id = ?",
        TEST_USER,
      ),
    ).toEqual([{ it: bindings(shared), theme: "light" }]);
    const sent = (await wireOf(sides, server)).get("hosts")?.get(id(2));
    expect(sent).toMatchObject({
      name: "renamed",
      pluginSettings: { snippets: { startupSnippetId: id(1) } },
    });
  });
});

describe("unlinking and keeping the data", () => {
  beforeEach(async () => {
    await addHost(server, id(1));
    addSnippet(server, id(2), "uptime", TEST_USER);
    addWorkspace(server, id(3), id(1));
    await laptop.sync();
    await unlink(laptop, "remote-1");
  });

  it("linking the same account again doubles nothing", async () => {
    laptop.exec(`UPDATE ${SNIPPETS} SET content = 'changed here'`);
    await linkAgain(laptop, "remote-1");
    await laptop.sync();
    await laptop.sync();

    for (const side of [server, laptop]) {
      expect(count(side, "ssh_data")).toBe(1);
      expect(count(side, SNIPPETS)).toBe(1);
      expect(count(side, WORKSPACES)).toBe(1);
    }
    expect(
      await laptop.run(() => laptop.host.replica.conflicts.list(TEST_USER)),
    ).toHaveLength(1);
  });

  it("a host deleted on the server meanwhile is asked about", async () => {
    server.exec("DELETE FROM ssh_data");
    advance(60_000);
    await linkAgain(laptop, "remote-1");
    await laptop.sync();
    const conflicts = await laptop.run(() =>
      laptop.host.replica.conflicts.list(TEST_USER),
    );
    expect(conflicts.map(({ syncId }) => syncId)).toEqual([id(1)]);
  });

  it("another account gets rows of its own that still know each other", async () => {
    await linkAgain(laptop, "remote-2");
    const wire = await wireOf(sides, laptop);
    const [host] = wire.get("hosts")!.keys();
    const [workspace] = wire.get("savedWorkspaces")!.values();
    expect(host).not.toBe(id(1));
    expect(JSON.parse(String(workspace.payload))).toMatchObject({
      tabs: [{ hostSyncId: host }],
    });
  });
});

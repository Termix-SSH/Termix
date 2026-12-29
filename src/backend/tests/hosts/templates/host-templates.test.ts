/**
 * Host templates on a real database, through the routes: the setup comes back
 * whole, without a secret, and still follows the defaults.
 */
import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getTableColumns } from "drizzle-orm";
import { hosts } from "../../../database/db/schema.js";
import type { PluginManifest } from "../../../plugins/sdk/manifest.js";
import { manifest as remoteDesktop } from "../../../features/remote-desktop/manifest.js";
import {
  ALICE,
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../../trash/trash-world.js";

type Row = Record<string, unknown>;

/** A made up community plugin with a secret of its own. */
const secretive = {
  id: "secretive",
  name: "Secretive",
  contributes: {
    settings: {
      host: {
        fields: [
          { key: "token", type: "secret", labelKey: "t" },
          { key: "level", type: "number", labelKey: "l", default: 1 },
        ],
      },
    },
  },
} as unknown as PluginManifest;

const manifests = [remoteDesktop as unknown as PluginManifest, secretive];

let world: World;
let app: express.Express;
let caller = TEST_USER;
let credentialId: number;
let jumpId: number;
let parentId: number;

const pass: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = caller;
  next();
};

async function createHost(body: Row): Promise<Row> {
  const res = await request(app).post("/host/db/host").send(body);
  expect(res.body.error).toBeUndefined();
  expect(res.status).toBe(200);
  return res.body;
}

async function readHost(id: unknown): Promise<Row> {
  const { readHostForUser } = await import("../../../hosts/host-reads.js");
  return (await readHostForUser(TEST_USER, String(id))) as Row;
}

async function saveTemplate(hostId: unknown, name = "Base"): Promise<Row> {
  const res = await request(app)
    .post("/host/templates")
    .send({ name, hostId: Number(hostId) });
  expect(res.body.error).toBeUndefined();
  return res.body;
}

const listTemplates = async (): Promise<Row[]> =>
  (await request(app).get("/host/templates")).body;

const setupOf = (template: Row) => template.setup as Row;

const plain = { ip: "10.0.0.1", port: 22, username: "root", authType: "none" };

/** Every field of a host, each different from its default. */
const full = (): Row => ({
  connectionType: "ssh",
  name: "full",
  ip: "10.1.1.1",
  port: 2222,
  sshPort: 2222,
  username: "deploy",
  folder: "Prod / Web",
  tags: ["a", "b"],
  pin: true,
  notes: "some notes",
  customFields: [{ name: "rack", value: "A1" }],
  color: "#aabbcc",
  icon: "server",
  authType: "credential",
  credentialId,
  overrideCredentialUsername: true,
  shareSshAuth: true,
  enableSsh: true,
  careful: true,
  forceKeyboardInteractive: true,
  jumpHosts: [{ hostId: jumpId }],
  portKnockSequence: [{ port: 7000, protocol: "udp", delay: 5 }],
  statusCheckEnabled: false,
  statusCheckInterval: 120,
  useSocks5: true,
  socks5ProxyChain: [
    { host: "p1", port: 1080, type: "socks5", username: "pu" },
  ],
  connectionOrigin: "remote",
  sshOptions: {
    keepaliveInterval: 11,
    keepaliveCountMax: 3,
    allowLegacyAlgorithms: false,
    agentForwarding: true,
    agentAsk: false,
    environmentVariables: [{ key: "A", value: "1" }],
    ipFamily: "ipv6",
  },
  protocolAuth: {
    rdp: {
      authType: "direct",
      username: "winuser",
      fields: { domain: "CORP" },
    },
    vnc: { authType: "credential", credentialId },
  },
});

beforeAll(async () => {
  world = await openWorld();
  const { setLoadedPlugins } = await import("../../../plugins/loaded.js");
  const loaded = manifests.map((manifest) => ({
    id: manifest.id,
    manifest,
    state: "active",
  }));
  setLoadedPlugins({
    list: () => loaded,
    get: (id: string) => loaded.find((plugin) => plugin.id === id),
    reportError: async () => {},
  } as never);
  for (const { id } of manifests) {
    world.sqlite
      .prepare(
        "INSERT OR REPLACE INTO plugins (id, name, version, manifest_json) VALUES (?, ?, '1.0.0', '{}')",
      )
      .run(id, id);
  }
  const { setHostProtocolSource } =
    await import("../../../hosts/protocol-auth/registry.js");
  setHostProtocolSource(() =>
    manifests.flatMap((manifest) =>
      (manifest.contributes?.protocols ?? []).map((protocol) => ({
        ...protocol,
        // rdp declares no secret field, so the test gives it one.
        credentialFields:
          protocol.id === "rdp"
            ? [{ key: "domain" }, { key: "pin", secret: true }]
            : protocol.credentialFields,
        pluginId: manifest.id,
        pluginName: manifest.name,
      })),
    ),
  );

  const { registerHostCreateRoutes } =
    await import("../../../hosts/routes/host-create-routes.js");
  const { registerHostTemplateRoutes } =
    await import("../../../hosts/routes/host-template-routes.js");
  const router = express.Router();
  const deps = {
    authenticateJWT: pass,
    requireDataAccess: pass,
    hostGuards: { view: pass, create: pass, edit: pass, delete: pass },
  };
  registerHostTemplateRoutes(router, deps);
  registerHostCreateRoutes(router, deps);
  app = express();
  app.use(express.json());
  app.use("/host", router);

  const { createCurrentCredentialRepository } =
    await import("../../../database/repositories/factory.js");
  const credential =
    await createCurrentCredentialRepository().createEncryptedForUser(
      TEST_USER,
      {
        name: "deploy key",
        authType: "password",
        username: "deploy",
        password: "cred-SECRET",
        userId: TEST_USER,
        usageCount: 0,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    );
  credentialId = Number(credential.id);
  jumpId = Number((await createHost({ ...plain, name: "jump" })).id);
  parentId = Number((await createHost({ ...plain, name: "parent" })).id);
}, 60_000);

afterAll(() => world?.close());

beforeEach(() => {
  caller = TEST_USER;
  world.sqlite.exec("SAVEPOINT test");
  return () => world.sqlite.exec("ROLLBACK TO test; RELEASE test");
});

/** What belongs to one host, or to the device or key it came with. */
const NOT_IN_TEMPLATE = [
  "id",
  "userId",
  "syncId",
  "name",
  "ip",
  "sortOrder",
  "createdAt",
  "updatedAt",
  "sharedSource",
  "password",
  "key",
  "keyPassword",
  "keyType",
  "sudoPassword",
  "socks5Password",
  "hostKeyFingerprint",
  "hostKeyType",
  "hostKeyAlgorithm",
  "hostKeyFirstSeen",
  "hostKeyLastVerified",
  "hostKeyChangedCount",
  "hostKeyChangedAt",
  "hostKeyTrustedBy",
];

describe("the setup of a host", () => {
  it("covers every host column that is not the host's own", async () => {
    const { cleanSetup } = await import("../../../hosts/templates/setup.js");
    const values = {
      ...full(),
      parentHostId: 3,
      localOnly: true,
      socks5Host: "p",
      socks5Port: 1,
      socks5Username: "u",
      defaultOverrides: { core: [] },
    };
    const kept = Object.keys(cleanSetup(values)!);
    const missing = Object.keys(getTableColumns(hosts)).filter(
      (column) => !kept.includes(column) && !NOT_IN_TEMPLATE.includes(column),
    );
    // A new host column goes in templates/setup.ts, or in the list above.
    expect(missing).toEqual([]);
  });

  it("comes back whole in a host made from it", async () => {
    const source = await createHost(full());
    const { setSetting } = await import("../../../plugins/settings.js");
    const id = Number(source.id);
    await setSetting(manifests[0], "host", id, "enableRdp", true);
    await setSetting(manifests[1], "host", id, "level", 7);
    world.sqlite
      .prepare("UPDATE ssh_data SET default_overrides = NULL WHERE id = ?")
      .run(id);

    const template = await saveTemplate(id);
    expect(template.missing).toEqual([]);
    const made = await createHost({
      templateId: template.id,
      name: "second",
      ip: "10.1.1.2",
    });
    expect(made).not.toHaveProperty("templateMissing");

    const own = ["id", "syncId", "name", "ip", "createdAt", "updatedAt"];
    const shape = async (hostId: unknown) => {
      const host = { ...(await readHost(hostId)) };
      for (const key of [...own, "editVersion"]) delete host[key];
      return host;
    };
    const before = await shape(id);
    expect(await shape(made.id)).toEqual(before);
    expect(before).toMatchObject({
      connectionOrigin: "remote",
      port: 2222,
      credentialId,
    });
    expect((await readHost(made.id)).name).toBe("second");
  });

  it("keeps a parent host instead of a folder", async () => {
    const source = await createHost({ ...plain, parentHostId: parentId });
    const template = await saveTemplate(source.id);
    const made = await createHost({ templateId: template.id, ip: "10.9.9.9" });
    expect((await readHost(made.id)).parentHostId).toBe(parentId);

    const inFolder = await createHost({
      templateId: template.id,
      ip: "10.9.9.8",
      folder: "Elsewhere",
    });
    expect(await readHost(inFolder.id)).toMatchObject({
      folder: "Elsewhere",
      parentHostId: null,
    });
  });
});

describe("secrets", () => {
  const SECRET = "SECRET-value";

  it("stores none of them, whichever field held one", async () => {
    const source = await createHost({
      ...full(),
      sudoPassword: SECRET,
      password: SECRET,
      socks5Host: "p",
      socks5Password: SECRET,
      socks5ProxyChain: [{ host: "p1", port: 1, password: SECRET }],
      jumpHosts: [{ hostId: jumpId, password: SECRET }],
      protocolAuth: {
        rdp: {
          authType: "direct",
          username: "u",
          password: SECRET,
          fields: { domain: "CORP", pin: SECRET },
        },
      },
    });
    const id = Number(source.id);
    const { setSetting } = await import("../../../plugins/settings.js");
    await setSetting(manifests[1], "host", id, "token", SECRET);
    await setSetting(manifests[0], "host", id, "guacamoleConfig", {
      "gateway-hostname": "gw",
      "gateway-password": SECRET,
      nested: [{ "gateway-password": SECRET }],
    });

    await saveTemplate(id);

    const [{ setup }] = world.rows("SELECT setup FROM host_templates");
    expect(String(setup)).not.toContain(SECRET);
    expect(String(setup)).not.toMatch(/"[a-z-]*password"\s*:/i);
    expect(String(setup)).not.toContain('"token"');
    expect(String(setup)).toContain('"gateway-hostname":"gw"');
  });

  it("drops every one the server is sent too", async () => {
    const { cleanSetup } = await import("../../../hosts/templates/setup.js");
    const cleaned = JSON.stringify(
      cleanSetup({
        ...full(),
        password: SECRET,
        key: SECRET,
        keyPassword: SECRET,
        sudoPassword: SECRET,
        socks5Password: SECRET,
        secretRefs: { password: SECRET },
        notes: { password: SECRET },
        terminalConfig: { sudoPassword: SECRET },
        sshOptions: { sudoPassword: SECRET },
        jumpHosts: [{ hostId: 1, password: SECRET }],
        socks5ProxyChain: [{ host: "a", password: SECRET }],
        protocolAuth: {
          rdp: { password: SECRET, fields: { pin: SECRET } },
          nobody: { password: SECRET, fields: { x: SECRET } },
        },
        pluginSettings: {
          secretive: { token: SECRET, undeclared: SECRET },
          "not-installed": { token: SECRET },
          "remote-desktop": {
            guacamoleConfig: { "gateway-password": SECRET },
          },
        },
      }),
    );
    expect(cleaned).not.toContain(SECRET);
  });

  it("leaves a key host asking for its key", async () => {
    const { cleanSetup } = await import("../../../hosts/templates/setup.js");
    expect(cleanSetup({ authType: "key", key: SECRET })).toMatchObject({
      authType: "key",
    });
  });
});

describe("host defaults", () => {
  async function setFolderDefaults(folder: string, set: Row) {
    world.sqlite
      .prepare(
        "INSERT INTO ssh_folders (user_id, name) SELECT @user, @folder WHERE NOT EXISTS (SELECT 1 FROM ssh_folders WHERE user_id = @user AND name = @folder)",
      )
      .run({ user: TEST_USER, folder });
    const [{ id }] = world.rows(
      "SELECT id FROM ssh_folders WHERE user_id = ? AND name = ?",
      TEST_USER,
      folder,
    );
    const { saveLevel } = await import("../../../hosts/defaults/service.js");
    await saveLevel(
      { level: "folder", userId: TEST_USER, folderId: Number(id) },
      {
        set: new Map(Object.entries(set)),
        unset: new Set(),
        errors: {},
      },
      TEST_USER,
    );
    const { recompute } = await import("../../../hosts/defaults/recompute.js");
    await recompute({ userIds: [TEST_USER] });
  }

  it("go on applying to a host made from a template", async () => {
    await createHost({ ...plain, folder: "Dev" });
    await setFolderDefaults("Dev", {
      "core.username": "dev",
      "core.sshPort": 2200,
      "core.keepaliveInterval": 30,
    });
    const source = await createHost({
      ip: "10.0.0.5",
      port: 2200,
      username: "dev",
      authType: "none",
      folder: "Dev",
      sshOptions: { keepaliveInterval: 30, keepaliveCountMax: 9 },
    });

    const template = await saveTemplate(source.id);
    const setup = setupOf(template);
    expect(setup).not.toHaveProperty("username");
    expect(setup).not.toHaveProperty("port");
    expect(setup.sshOptions).toEqual({ keepaliveCountMax: 9 });
    expect(setup.defaultOverrides).toMatchObject({
      core: ["auth", "keepaliveCountMax"],
    });

    // The default moves on between saving the template and using it.
    await setFolderDefaults("Dev", { "core.username": "changed" });
    const made = await createHost({ templateId: template.id, ip: "10.0.0.6" });
    expect(await readHost(made.id)).toMatchObject({
      username: "changed",
      port: 2200,
      sshPort: 2200,
      sshOptions: { keepaliveInterval: 30, keepaliveCountMax: 9 },
    });

    // And once more after it.
    await setFolderDefaults("Dev", {
      "core.username": "again",
      "core.keepaliveCountMax": 2,
    });
    expect(await readHost(made.id)).toMatchObject({
      username: "again",
      sshOptions: { keepaliveCountMax: 9 },
    });
  });

  it("of the folder the new host goes in are the ones used", async () => {
    await createHost({ ...plain, folder: "One" });
    await createHost({ ...plain, folder: "Two" });
    await setFolderDefaults("One", { "core.username": "one" });
    await setFolderDefaults("Two", { "core.username": "two" });
    const source = await createHost({
      ip: "10.0.0.5",
      port: 22,
      authType: "none",
      folder: "One",
    });
    const template = await saveTemplate(source.id);
    const made = await createHost({
      templateId: template.id,
      ip: "10.0.0.6",
      folder: "Two",
    });
    expect((await readHost(made.id)).username).toBe("two");
  });

  it("keep a value the request names as the host's own", async () => {
    const source = await createHost({ ...plain });
    const template = await saveTemplate(source.id);
    const made = await createHost({
      templateId: template.id,
      ip: "10.0.0.6",
      username: "named",
      sshPort: 2022,
    });
    const host = await readHost(made.id);
    expect(host).toMatchObject({
      username: "named",
      port: 2022,
      sshPort: 2022,
    });
    expect((host.defaultOverrides as Record<string, string[]>).core).toEqual(
      expect.arrayContaining(["username", "sshPort"]),
    );
  });
});

describe("links to something that is gone", () => {
  it("starts without the credential, jump host and parent host", async () => {
    const jump = await createHost({ ...plain, name: "going" });
    const up = await createHost({ ...plain, name: "going too" });
    const source = await createHost({
      ...full(),
      folder: null,
      parentHostId: up.id,
      jumpHosts: [{ hostId: jumpId }, { hostId: jump.id }],
    });
    const template = await saveTemplate(source.id);
    const { deleteOwnedHost } = await import("../../../hosts/delete-host.js");
    const { deleteOwnedCredential } =
      await import("../../../hosts/delete-credential.js");
    await deleteOwnedHost(TEST_USER, Number(jump.id));
    await deleteOwnedHost(TEST_USER, Number(up.id));
    await deleteOwnedCredential(TEST_USER, credentialId);

    const [listed] = await listTemplates();
    expect([...(listed.missing as string[])].sort()).toEqual([
      "credential",
      "jumpHosts",
      "parentHost",
    ]);
    expect(setupOf(listed)).toMatchObject({
      authType: "password",
      jumpHosts: [{ hostId: jumpId }],
      protocolAuth: { vnc: { authType: "direct" } },
    });

    const made = await createHost({ templateId: template.id, ip: "10.0.0.7" });
    expect(made.templateMissing).toEqual(listed.missing);
    expect(await readHost(made.id)).toMatchObject({
      authType: "password",
      credentialId: null,
      parentHostId: null,
      jumpHosts: [{ hostId: jumpId }],
    });
  });
});

describe("someone else", () => {
  it("sees, uses, renames and deletes nothing, and saves nothing", async () => {
    const template = await saveTemplate(WEB_01);
    caller = ALICE;
    expect(await listTemplates()).toEqual([]);
    const path = `/host/templates/${template.id}`;
    const statuses = [
      await request(app).put(path).send({ name: "mine" }),
      await request(app).delete(path),
      await request(app)
        .post("/host/db/host")
        .send({ ip: "10.0.0.9", port: 22, templateId: template.id }),
      await request(app)
        .post("/host/templates")
        .send({ name: "x", hostId: jumpId }),
    ].map((res) => res.status);
    expect(statuses).toEqual([404, 404, 404, 404]);
    caller = TEST_USER;
    expect((await listTemplates()).map((row) => row.name)).toEqual(["Base"]);
  });

  it("does not save a host shared with them", async () => {
    // web-01 is shared with Alice in the fixture or not at all.
    caller = ALICE;
    const res = await request(app)
      .post("/host/templates")
      .send({ name: "x", hostId: WEB_01 });
    expect(res.status).toBe(404);
  });
});

describe("the routes", () => {
  it("rename and delete one", async () => {
    const template = await saveTemplate(jumpId, " Base ");
    expect(template.name).toBe("Base");
    const path = `/host/templates/${template.id}`;
    expect((await request(app).put(path).send({ name: "New" })).status).toBe(
      200,
    );
    expect((await listTemplates())[0].name).toBe("New");
    expect((await request(app).delete(path)).status).toBe(200);
    expect(await listTemplates()).toEqual([]);
    expect((await readHost(jumpId)).name).toBe("jump");
  });

  it("refuse a bad name, a bad host and one too many", async () => {
    const post = async (body: Row) =>
      (await request(app).post("/host/templates").send(body)).status;
    expect(await post({ name: " ", hostId: jumpId })).toBe(400);
    expect(await post({ name: "x".repeat(65), hostId: jumpId })).toBe(400);
    expect(await post({ name: "a" })).toBe(400);
    const add = world.sqlite.prepare(
      "INSERT INTO host_templates (user_id, name, setup) VALUES (?, 'n', '{}')",
    );
    for (let i = 0; i < 100; i++) add.run(TEST_USER);
    expect(await post({ name: "a", hostId: jumpId })).toBe(409);
  });

  it("refuse a setup that is too large to store", async () => {
    const source = await createHost({ ...plain, notes: "n".repeat(70_000) });
    const res = await request(app)
      .post("/host/templates")
      .send({ name: "big", hostId: source.id });
    expect(res.status).toBe(400);
    expect(world.rows("SELECT id FROM host_templates")).toEqual([]);
  });

  it("still needs an address and refuses an unknown template", async () => {
    const template = await saveTemplate(jumpId);
    const post = async (body: Row) =>
      (await request(app).post("/host/db/host").send(body)).status;
    expect(await post({ templateId: template.id })).toBe(400);
    expect(await post({ ...plain, templateId: 9999 })).toBe(404);
    expect(await post({ ...plain, templateId: "1 or 1" })).toBe(404);
  });
});

describe("sync", () => {
  async function store() {
    const { getEntity } = await import("../../../plugins/sync-registry.js");
    const sync = await import("../../../sync/store.js");
    return { entity: getEntity("hostTemplates")!, ...sync };
  }

  it("sends links as sync ids and brings them back", async () => {
    const source = await createHost(full());
    await saveTemplate(source.id);
    const { entity, loadWireRows, writeWireRow, createResolvers } =
      await store();
    const resolvers = createResolvers(TEST_USER);
    const [sent] = (
      await loadWireRows(entity, TEST_USER, resolvers)
    ).rows.values();
    const wire = JSON.parse(String(sent.wire.setup));
    expect(typeof wire.credentialId).toBe("string");
    expect(typeof wire.jumpHosts[0].hostId).toBe("string");
    expect(typeof wire.protocolAuth.vnc.credentialId).toBe("string");

    const [before] = world.rows("SELECT setup FROM host_templates");
    world.sqlite.exec("DELETE FROM host_templates");
    await writeWireRow(entity, TEST_USER, sent.wire, resolvers);
    const [after] = world.rows("SELECT setup FROM host_templates");
    expect(JSON.parse(String(after.setup))).toEqual(
      JSON.parse(String(before.setup)),
    );
    const again = await loadWireRows(entity, TEST_USER, resolvers);
    expect(again.rows.get(sent.syncId)?.hash).toBe(sent.hash);
  });

  it("keeps a link this side does not know and reads it as missing", async () => {
    const { entity, loadWireRows, writeWireRow, createResolvers } =
      await store();
    const resolvers = createResolvers(TEST_USER);
    const setup = {
      authType: "credential",
      credentialId: "elsewhere",
      jumpHosts: [{ hostId: "nor-this" }],
      defaultOverrides: { core: ["auth", "jumpHosts"] },
    };
    const wire = { syncId: "t1", name: "T", setup: JSON.stringify(setup) };
    await writeWireRow(entity, TEST_USER, wire, resolvers);
    const sent = await loadWireRows(entity, TEST_USER, resolvers);
    expect(JSON.parse(String(sent.rows.get("t1")?.wire.setup))).toMatchObject(
      setup,
    );
    expect((await listTemplates())[0].missing).toEqual([
      "credential",
      "jumpHosts",
    ]);
  });

  it("stores no secret a client pushes, and no bad row", async () => {
    const { entity, writeWireRow, createResolvers } = await store();
    const resolvers = createResolvers(TEST_USER);
    const push = (row: Row) =>
      writeWireRow(entity, TEST_USER, { syncId: "t2", ...row }, resolvers);
    await push({
      name: "T",
      setup: JSON.stringify({
        password: "SECRET",
        credentialId: 1,
        pluginSettings: { gone: { token: "SECRET" } },
      }),
    });
    const [row] = world.rows("SELECT setup FROM host_templates");
    expect(String(row.setup)).not.toContain("SECRET");
    expect(JSON.parse(String(row.setup)).credentialId).toBeNull();
    await expect(push({ name: "", setup: "{}" })).rejects.toThrow();
    await expect(
      push({ name: "T", setup: JSON.stringify({ notes: "n".repeat(70000) }) }),
    ).rejects.toThrow();
  });

  it("keeps a template of a host kept on this device here", async () => {
    const source = await createHost({ ...plain, localOnly: true });
    await saveTemplate(source.id);
    const { entity, loadWireRows, createResolvers } = await store();
    const sent = await loadWireRows(
      entity,
      TEST_USER,
      createResolvers(TEST_USER),
    );
    expect(sent.rows.size).toBe(0);
  });
});

it("goes away with its user", async () => {
  await saveTemplate(jumpId);
  const { createCurrentHostTemplateRepository } =
    await import("../../../database/repositories/factory.js");
  await createCurrentHostTemplateRepository().deleteByUserId(TEST_USER);
  expect(world.rows("SELECT id FROM host_templates")).toEqual([]);
});

import express, { type RequestHandler } from "express";
import request from "supertest";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  WEB_01,
  type World,
} from "../trash/trash-world.js";

/** Two people saving one record, on a real 26.12 database. */

const { pass, signedIn } = vi.hoisted(() => {
  const pass: RequestHandler = (_req, _res, next) => next();
  const signedIn: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = String(
      req.headers["x-user"],
    );
    next();
  };
  return { pass, signedIn };
});
vi.mock("../../credentials/routes/guards.js", () => ({
  authenticateJWT: signedIn,
  requireDataAccess: pass,
  permissionManager: { requirePermission: () => pass },
}));

let world: World;
let app: express.Express;
let read: typeof import("../../hosts/host-reads.js").readHostForUser;
let credentialId: number;

beforeAll(async () => {
  world = await openWorld();
  const { registerHostUpdateRoutes } =
    await import("../../hosts/routes/host-update-routes.js");
  const { registerCredentialChangeRoutes } =
    await import("../../credentials/routes/credential-change-routes.js");
  read = (await import("../../hosts/host-reads.js")).readHostForUser;
  app = express();
  app.use(express.json());
  const hosts = express.Router();
  registerHostUpdateRoutes(hosts, {
    authenticateJWT: signedIn,
    requireDataAccess: pass,
    hostGuards: { view: pass, create: pass, edit: pass, delete: pass },
  });
  app.use("/host", hosts);
  const logins = express.Router();
  registerCredentialChangeRoutes(logins);
  app.use("/logins", logins);
  credentialId = Number(
    world.rows(
      "SELECT id FROM ssh_credentials WHERE user_id = ? AND password IS NOT NULL",
      TEST_USER,
    )[0].id,
  );
}, 60_000);
afterAll(() => world?.close());

beforeEach(() => {
  world.sqlite.exec(
    `UPDATE host_access SET permission_level = 'edit' WHERE host_id = ${WEB_01}`,
  );
});

type Body = Record<string, unknown>;

/** The host as a form sends it back. */
async function loaded(userId = TEST_USER): Promise<Body> {
  const host = (await read(userId, String(WEB_01))) as Body;
  return {
    name: host.name,
    ip: host.ip,
    port: host.port,
    username: host.username,
    folder: host.folder,
    tags: host.tags,
    notes: host.notes,
    editVersion: host.editVersion,
    ...(userId === TEST_USER ? { authType: host.authType } : {}),
  };
}
const put = (body: Body, userId = TEST_USER) =>
  request(app).put(`/host/db/host/${WEB_01}`).set("x-user", userId).send(body);

describe("saving a host someone else saved in between", () => {
  it("is refused with what changed and how the host is now", async () => {
    const theirs = await loaded(ALICE);
    expect((await put(theirs, ALICE)).status).toBe(200);

    const mine = await loaded();
    const first = await put(
      { ...theirs, notes: "from alice", editVersion: undefined },
      ALICE,
    );
    expect(first.status).toBe(200);
    expect(first.body.editVersion).toBeTruthy();

    const second = await put({ ...mine, name: "mine" });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({
      code: "EDIT_CONFLICT",
      changed: ["notes"],
      current: { notes: "from alice" },
    });
    expect((await loaded()).notes).toBe("from alice");
    expect((await loaded()).name).not.toBe("mine");

    // Saved again on top of what is there now.
    const third = await put({
      ...mine,
      name: "mine",
      notes: "from alice",
      editVersion: second.body.current.editVersion,
    });
    expect(third.status).toBe(200);
    expect(await loaded()).toMatchObject({ name: "mine", notes: "from alice" });
  });

  it("names a changed secret and never shows it", async () => {
    const mine = await loaded();
    await put({ ...mine, password: "typed-by-the-owner" });
    const refused = await put({ ...mine, notes: "late" });
    expect(refused.status).toBe(409);
    expect(refused.body.changed).toContain("password");
    expect(refused.text).not.toContain("typed-by-the-owner");
    const stored = String(
      world.rows("SELECT password FROM ssh_data WHERE id = ?", WEB_01)[0]
        .password,
    );
    expect(refused.text).not.toContain(stored);
  });

  it("notices tool settings and other logins too", async () => {
    const mine = await loaded();
    const [plugin] = world.rows("SELECT id FROM plugins LIMIT 1");
    world.sqlite.exec(
      `INSERT INTO plugin_settings (plugin_id, scope, scope_id, key, value, updated_at)
       VALUES ('${plugin.id}', 'host', '${WEB_01}', 'someKey', '1', '2026-01-01');
       INSERT INTO host_protocol_auth (host_id, user_id, protocol, auth_type, username)
       VALUES (${WEB_01}, '${TEST_USER}', 'edittest', 'direct', 'x')`,
    );
    const refused = await put(mine);
    expect(refused.status).toBe(409);
    expect(refused.body.changed).toEqual([
      `pluginSettings.${plugin.id}.someKey`,
      "protocolAuth.edittest.authType",
      "protocolAuth.edittest.username",
    ]);
  });

  it("lets only one of two saves at the same moment through", async () => {
    const mine = await loaded();
    const both = await Promise.all([
      put({ ...mine, notes: "one" }),
      put({ ...mine, notes: "two" }),
    ]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 409]);
  });

  it("works as before for a client that sends no version", async () => {
    const { editVersion: _version, ...old } = await loaded();
    await put({ ...old, notes: "newer" });
    const res = await put({ ...old, notes: "older app" });
    expect(res.status).toBe(200);
    expect((await loaded()).notes).toBe("older app");
  });

  it("gives the version only to people who may edit", async () => {
    expect((await loaded(ALICE)).editVersion).toBeTruthy();
    world.sqlite.exec(
      `UPDATE host_access SET permission_level = 'view' WHERE host_id = ${WEB_01}`,
    );
    expect((await loaded(ALICE)).editVersion).toBeUndefined();
  });
});

describe("the notes card", () => {
  const patch = (body: Body) =>
    request(app)
      .patch(`/host/db/host/${WEB_01}/notes`)
      .set("x-user", TEST_USER)
      .send(body);

  it("does not save over notes it did not start from", async () => {
    await patch({ notes: "first" });
    const refused = await patch({ notes: "mine", base: "older" });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({
      code: "EDIT_CONFLICT",
      current: { notes: "first" },
    });
    expect((await patch({ notes: "mine", base: "first" })).status).toBe(204);
    expect((await patch({ notes: "no base" })).status).toBe(204);
    expect((await loaded()).notes).toBe("no base");
  });
});

describe("saving a credential someone else saved in between", () => {
  const save = (body: Body) =>
    request(app)
      .put(`/logins/${credentialId}`)
      .set("x-user", TEST_USER)
      .send(body);

  it("is refused with the current one, secrets only by name", async () => {
    const { credentialEditVersion } =
      await import("../../edits/edit-version.js");
    const editVersion = await credentialEditVersion(credentialId);
    const first = await save({ password: "their-new-secret", editVersion });
    expect(first.status).toBe(200);
    const second = await save({ name: "mine", editVersion });
    expect(second.status).toBe(409);
    expect(second.body).toMatchObject({
      code: "EDIT_CONFLICT",
      changed: ["password"],
      current: { id: credentialId, editVersion: first.body.editVersion },
    });
    expect(second.text).not.toContain("their-new-secret");
    const again = await save({
      name: "mine",
      editVersion: second.body.current.editVersion,
    });
    expect(again.body.name).toBe("mine");
    expect((await save({ name: "old app" })).status).toBe(200);
  });
});

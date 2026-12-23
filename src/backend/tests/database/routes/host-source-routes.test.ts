import express, { type RequestHandler } from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceField } from "../../../../types/host-sources.js";
import { SourceError, type ListInput } from "../../../hosts/sources/types.js";
import { machine, setUp, USER } from "../../hosts/sources/support.js";

const mocks = vi.hoisted(() => ({
  store: null as unknown,
  allowed: true,
  linked: false,
  running: false,
  audit: vi.fn(async (_entry: object) => {}),
  start: vi.fn((_source: object, _picks?: ReadonlySet<string>) => true),
}));

vi.mock("../../../crypto/user-keys.js", () => {
  const key = Buffer.alloc(32, 7);
  return {
    UserKeyManager: {
      getInstance: () => ({ getUserDEK: () => key, tryGetUserDEK: () => key }),
    },
  };
});
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentHostSourceRepository: () => mocks.store,
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ hasPermission: async () => mocks.allowed }),
  },
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: mocks.audit,
  getAuditUsername: async () => "alice",
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));
vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async (id: number) => (id === 7 ? { id } : null),
}));
vi.mock("../../../plugins/manage.js", () => ({
  isLinkedDesktop: async () => mocks.linked,
}));
vi.mock("../../../jobs/jobs.js", () => ({ jobs: { start: vi.fn() } }));
vi.mock("../../../notify/core-notify.js", () => ({ sendCoreAlert: vi.fn() }));
vi.mock("../../../hosts/sources/run.js", async (original) => ({
  ...(await original<object>()),
  startSourceJob: mocks.start,
  isSourceRunning: () => mocks.running,
}));

const { DataCrypto } = await import("../../../crypto/data-crypto.js");
DataCrypto.initialize();
const { registerHostSourceRoutes } =
  await import("../../../database/routes/host-source-routes.js");
const { registerSourceType } =
  await import("../../../hosts/sources/registry.js");

const fields: SourceField[] = [
  {
    key: "url",
    kind: "text",
    labelKey: "url",
    required: true,
    bindsSecrets: true,
  },
  { key: "token", kind: "secret", labelKey: "token", required: true },
  { key: "hostId", kind: "host", labelKey: "host" },
  { key: "tls", kind: "switch", labelKey: "tls" },
  {
    key: "region",
    kind: "select",
    labelKey: "region",
    options: [{ value: "eu", labelKey: "eu" }],
  },
  {
    key: "size",
    kind: "select",
    labelKey: "size",
    default: "all",
    options: [
      { value: "all", labelKey: "all" },
      { value: "big", labelKey: "big" },
    ],
  },
];
const form = {
  type: "fake",
  name: " Lab ",
  config: { url: "https://lab", token: "s3cret", extra: "x" },
};

let t: Awaited<ReturnType<typeof setUp>>;
let unregister: () => void;
let userId: string;
let apiKeyGrant: { hostIds: number[] | null } | undefined;
const list = vi.fn();
const added = vi.fn(async (_config: Record<string, unknown>) => {});

beforeEach(async () => {
  vi.clearAllMocks();
  Object.assign(mocks, { allowed: true, linked: false, running: false });
  userId = USER;
  apiKeyGrant = undefined;
  t = await setUp();
  mocks.store = t.store;
  await t.adapter.exec(`
    INSERT INTO ssh_credentials (id, user_id, name, auth_type)
    VALUES (7, 'user-1', 'Key', 'key');
  `);
  list.mockResolvedValue({ machines: [machine("1"), machine("2")] });
  unregister = registerSourceType({ ...t.type, fields, list, added });
});
afterEach(async () => {
  unregister();
  await t.adapter.close();
});

const pass: RequestHandler = (_req, _res, next) => next();
function api(method: "get" | "post" | "patch" | "delete", path: string) {
  const router = express.Router();
  registerHostSourceRoutes(router, {
    authenticateJWT: (req, _res, next) => {
      Object.assign(req, { userId, apiKeyGrant });
      next();
    },
    requireViewPermission: pass,
    requireCreatePermission: pass,
    requireDataAccess: pass,
  });
  const app = express();
  app.use(express.json());
  app.use("/host", router);
  return request(app)[method](`/host/sources${path}`);
}

const add = async (values: object = {}) =>
  (
    await api("post", "")
      .send({ ...form, ...values })
      .expect(201)
  ).body.source;

describe("adding a source", () => {
  it("saves it, starts the import and never sends the secret back", async () => {
    const response = await api("post", "").send({
      ...form,
      authType: "credential",
      credentialId: 7,
      folder: "lab",
      keepInSync: true,
      picks: ["1"],
    });
    expect(response.status).toBe(201);
    expect(response.body.source).toMatchObject({
      name: "Lab",
      config: {
        url: "https://lab",
        hostId: null,
        tls: false,
        region: "",
        size: "all",
      },
      savedSecrets: ["token"],
      authType: "credential",
      credentialId: 7,
      folder: "lab",
      keepInSync: true,
      onGone: "keep",
      hosts: 0,
      available: true,
    });
    expect(JSON.stringify(response.body)).not.toContain("s3cret");
    const saved = (await t.store.findForUser(USER, response.body.source.id))!;
    expect(saved.config).not.toContain("s3cret");
    expect(t.store.openSecrets(saved)).toEqual({ token: "s3cret" });
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ id: saved.id }),
      new Set(["1"]),
    );
    expect(added).toHaveBeenCalledTimes(1);
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "create_host_source" }),
    );
  });

  it("imports nothing without picks", async () => {
    await add();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each([
    ["name", { name: " " }],
    ["name", { name: 5 }],
    ["url", { config: { token: "x" } }],
    ["token", { config: { url: "x" } }],
    ["config", { config: [] }],
    ["hostId", { config: { ...form.config, hostId: "x" } }],
    ["region", { config: { ...form.config, region: "mars" } }],
    ["authType", { authType: "password" }],
    ["authType", { authType: "key" }],
    ["authType", { authType: "DROP TABLE" }],
    ["credentialId", { authType: "credential", credentialId: 8 }],
    ["intervalMinutes", { intervalMinutes: 1 }],
    ["placement", { placement: "moon" }],
    ["onGone", { onGone: "burn" }],
    ["picks", { picks: "1" }],
    ["picks", { picks: [1] }],
  ])("names the wrong field: %s %o", async (field, values) => {
    const response = await api("post", "").send({ ...form, ...values });
    expect(response.status).toBe(400);
    expect(response.body.field).toBe(field);
    expect(await t.store.listByUser(USER)).toEqual([]);
  });

  it("needs the permission and a type that is on", async () => {
    mocks.allowed = false;
    const denied = await api("post", "").send(form);
    expect(denied.status).toBe(422);
    expect(denied.body.message.key).toBe("hostSources.error.notAllowed");
    mocks.allowed = true;
    const off = await api("post", "").send({ ...form, type: "gone" });
    expect(off.status).toBe(422);
    expect(off.body.message.key).toBe("hostSources.error.typeOff");
  });
});

describe("listing the machines", () => {
  it("says which host each one is already", async () => {
    const source = await add({ folder: "lab" });
    const saved = (await t.store.findForUser(USER, source.id))!;
    await t.sync(saved, [machine("1"), machine("2")], { picks: ["1"] });
    list.mockResolvedValue({
      machines: [
        machine("1"),
        machine("2"),
        machine("3", {
          name: "",
          addresses: [],
          system: null,
          state: null,
          optional: true,
        }),
      ],
      label: "cluster",
    });
    const response = await api("post", "/preview").send({
      id: source.id,
      config: { url: "https://lab" },
    });
    expect(response.status).toBe(200);
    expect(response.body.folder).toBe("cluster");
    expect(response.body.machines).toMatchObject([
      { id: "1", status: "linked", hostName: "m-1", optional: false },
      { id: "2", status: "skipped", hostId: null },
      { id: "3", name: "3", address: null, status: "new", optional: true },
    ]);
    // The saved token went along although the form left it empty.
    const input = list.mock.calls[0][0] as ListInput;
    expect(input).toMatchObject({ quick: true, secrets: { token: "s3cret" } });
  });

  it("gives the reason as a text key, never raw output", async () => {
    list.mockRejectedValue(new SourceError("x.refused", { name: "lab" }));
    const refused = await api("post", "/preview").send(form);
    expect(refused.status).toBe(422);
    expect(refused.body.message).toEqual({
      key: "x.refused",
      params: { name: "lab" },
    });
    list.mockRejectedValue(new Error("token s3cret was wrong"));
    const broken = await api("post", "/preview").send(form);
    expect(broken.status).toBe(500);
    expect(broken.text).not.toContain("s3cret");
  });
});

describe("a saved source", () => {
  it("is listed with its counts and the type's fields", async () => {
    const source = await add({ keepInSync: true });
    const saved = (await t.store.findForUser(USER, source.id))!;
    await t.sync(saved, [machine("1"), machine("2")]);
    await t.sync(saved, [machine("1")]);
    const { body } = await api("get", "");
    expect(body.linked).toBe(false);
    expect(body.sources).toMatchObject([{ id: source.id, hosts: 2, gone: 1 }]);
    const host = await t.fake.byName("m-2");
    expect((await api("get", `/of/${host!.id}`)).body.source).toEqual({
      sourceId: source.id,
      name: "Lab",
      type: "fake",
      gone: true,
    });
    expect((await api("get", "/of/999")).body.source).toBeNull();
    expect((await api("get", "/types")).body.types).toEqual([
      {
        id: "fake",
        nameKey: "fake.name",
        fields,
        defaultUsername: "root",
        parentLabelKey: null,
      },
    ]);
  });

  it("keeps the secret when it is left empty", async () => {
    const source = await add();
    const response = await api("patch", `/${source.id}`).send({
      name: "Home",
      config: { url: "https://lab", token: "" },
      picks: ["2"],
    });
    expect(response.body.source).toMatchObject({
      name: "Home",
      savedSecrets: ["token"],
    });
    expect(
      t.store.openSecrets((await t.store.findForUser(USER, source.id))!),
    ).toEqual({ token: "s3cret" });
    expect(mocks.start).toHaveBeenCalledTimes(1);
  });

  it("never sends a saved secret to another server", async () => {
    const source = await add();
    list.mockClear();
    const config = { url: "https://evil", token: "" };
    const preview = await api("post", "/preview").send({
      id: source.id,
      config,
    });
    expect(preview.status).toBe(400);
    expect(list).not.toHaveBeenCalled();
    await api("patch", `/${source.id}`)
      .send({ name: "Lab", config })
      .expect(400);
    const saved = (await t.store.findForUser(USER, source.id))!;
    expect(JSON.parse(saved.config).url).toBe("https://lab");
    // With a new secret it is a normal change.
    await api("patch", `/${source.id}`)
      .send({ name: "Lab", config: { ...config, token: "other" } })
      .expect(200);
  });

  it("syncs once at a time", async () => {
    const source = await add();
    expect((await api("post", `/${source.id}/sync`)).status).toBe(202);
    mocks.start.mockReturnValueOnce(false);
    expect((await api("post", `/${source.id}/sync`)).status).toBe(409);
  });

  it("leaves its hosts when it is removed", async () => {
    const source = await add({ keepInSync: true });
    await t.sync((await t.store.findForUser(USER, source.id))!, [machine("1")]);
    await api("delete", `/${source.id}`).expect(200);
    expect(await t.store.listByUser(USER)).toEqual([]);
    expect(await t.fake.all()).toHaveLength(1);
  });

  it("is only there for its owner", async () => {
    const source = await add();
    userId = "user-2";
    expect((await api("get", "")).body.sources).toEqual([]);
    for (const response of [
      await api("post", "/preview").send({ ...form, id: source.id }),
      await api("patch", `/${source.id}`).send(form),
      await api("post", `/${source.id}/sync`),
      await api("delete", `/${source.id}`),
      await api("delete", "/abc"),
    ]) {
      expect(response.status).toBe(404);
    }
    expect(await t.store.listByUser(USER)).toHaveLength(1);
  });
});

it("changes nothing on a linked desktop", async () => {
  mocks.linked = true;
  expect((await api("get", "")).body.linked).toBe(true);
  for (const response of [
    await api("post", "").send(form),
    await api("post", "/preview").send(form),
    await api("patch", "/1").send(form),
    await api("delete", "/1"),
    await api("post", "/1/sync"),
  ]) {
    expect(response.status).toBe(409);
  }
});

it("refuses an API key that is limited to some hosts", async () => {
  apiKeyGrant = { hostIds: [1] };
  expect((await api("get", "")).status).toBe(403);
  expect((await api("post", "").send(form)).status).toBe(403);
  apiKeyGrant = { hostIds: null };
  expect((await api("get", "")).status).toBe(200);
});

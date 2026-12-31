import express, { type RequestHandler } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  permissions: new Set<string>(),
  settings: new Map<string, string>(),
  hostAccess: true,
  credential: null as { username: string } | null,
  run: null as object | null,
  start: vi.fn(),
  add: vi.fn(async () => ({ added: 1, skipped: 0, failed: 0 })),
  audit: vi.fn(async (_entry: object) => {}),
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: mocks.audit,
  getAuditUsername: async () => "alice",
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentSettingsRepository: () => ({
    get: async (key: string) => mocks.settings.get(key) ?? null,
    set: async (key: string, value: string) => {
      mocks.settings.set(key, value);
    },
  }),
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: mocks.hostAccess }),
    }),
  },
}));
vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async () => mocks.credential,
}));
vi.mock("../../../hosts/scan/hosts.js", () => ({
  addFoundHosts: mocks.add,
  scanRows: async (_userId: string, found: Iterable<object>) => [...found],
}));
vi.mock("../../../hosts/scan/runs.js", () => ({
  assertRoom: vi.fn(),
  currentRun: () => mocks.run,
  startRun: mocks.start,
  stopRun: () => true,
}));

const { registerHostScanRoutes } =
  await import("../../../hosts/routes/host-scan-routes.js");

let users = 0;
let userId = "";

const needs =
  (permission: string): RequestHandler =>
  (_req, res, next) =>
    mocks.permissions.has(permission)
      ? next()
      : void res.status(403).json({ error: "Insufficient permissions" });

const app = express();
app.use(express.json());
const router = express.Router();
registerHostScanRoutes(router, {
  authenticateJWT: (req, _res, next) => {
    (req as unknown as { userId: string }).userId = userId;
    next();
  },
  requireScanPermission: needs("network.scan"),
  requireViewPermission: needs("hosts.view"),
  requireCreatePermission: needs("hosts.create"),
  requireDataAccess: (_req, _res, next) => next(),
  requireAdminSettings: needs("admin.settings.manage"),
});
app.use("/host", router);

beforeEach(() => {
  userId = `u${++users}`;
  mocks.permissions = new Set(["network.scan", "hosts.view", "hosts.create"]);
  mocks.settings.clear();
  mocks.hostAccess = true;
  mocks.credential = null;
  mocks.run = null;
  mocks.audit.mockClear();
  mocks.add.mockClear();
  mocks.start.mockReset().mockImplementation(async (input) => ({
    state: "running",
    found: new Map(),
    range: input.range,
  }));
});

const scan = (body: object) => request(app).post("/host/scan").send(body);

describe("scan routes", () => {
  it("answers 403 without network.scan", async () => {
    mocks.permissions = new Set(["hosts.create"]);
    for (const call of [
      request(app).get("/host/scan"),
      scan({ range: "10.0.0.1" }),
      request(app).post("/host/scan/stop"),
      request(app)
        .post("/host/scan/add")
        .send({ addresses: ["10.0.0.1"] }),
    ]) {
      expect((await call).status).toBe(403);
    }
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("needs hosts.view too, since rows name saved hosts", async () => {
    mocks.permissions = new Set(["network.scan"]);
    await request(app).get("/host/scan").expect(403);
  });

  it("starts a scan and audits the range and count", async () => {
    const res = await scan({ range: "10.0.0.0/29" });
    expect(res.status).toBe(202);
    expect(mocks.start.mock.calls[0][0]).toMatchObject({
      ports: [22, 3389, 5900],
      viaHostId: null,
    });
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "network_scan",
        resourceName: "10.0.0.0/29",
        details: expect.stringContaining('"addresses":6'),
        success: true,
      }),
    );
  });

  it.each([
    ["127.0.0.1", "blockedRange"],
    ["169.254.169.254", "blockedRange"],
    ["::ffff:10.0.0.1", "ipv4Only"],
    ["localhost", "invalidRange"],
    ["10.0.0.0/16", "tooLarge"],
    ["1.1.1.1", "publicRange"],
  ])("refuses %s and notes it", async (range, code) => {
    const res = await scan({ range });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe(code);
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.audit).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, errorMessage: code }),
    );
  });

  it("scans public ranges once an admin allows it", async () => {
    expect(
      (
        await request(app)
          .put("/host/scan/settings")
          .send({ allowPublic: true })
      ).status,
    ).toBe(403);
    mocks.permissions.add("admin.settings.manage");
    expect(
      (await request(app).put("/host/scan/settings").send({ allowPublic: 1 }))
        .status,
    ).toBe(400);
    await request(app).put("/host/scan/settings").send({ allowPublic: true });
    expect((await request(app).get("/host/scan/settings")).body).toEqual({
      allowPublic: true,
    });
    expect((await scan({ range: "1.1.1.1" })).status).toBe(202);
  });

  it("needs connect access to scan through a host", async () => {
    mocks.hostAccess = false;
    const res = await scan({ range: "10.0.0.1", viaHostId: 3 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("noAccess");
  });

  it("limits how often one user scans", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await scan({ range: "10.0.0.1" })).status).toBe(202);
    }
    expect((await scan({ range: "10.0.0.1" })).status).toBe(429);
  });

  it("adds only addresses the scan found", async () => {
    const add = (body: object) =>
      request(app).post("/host/scan/add").send(body);
    expect((await add({ addresses: [] })).status).toBe(400);
    expect((await add({ addresses: ["10.0.0.1"] })).status).toBe(404);
    mocks.run = {
      found: new Map([["10.0.0.1", { address: "10.0.0.1" }]]),
    };
    expect(
      (await add({ addresses: ["10.0.0.1"], credentialId: 5 })).status,
    ).toBe(400);
    mocks.credential = { username: "admin" };
    const res = await add({
      addresses: ["10.0.0.1", "127.0.0.1"],
      credentialId: 5,
      tags: ["a,b", ""],
    });
    expect(res.body).toEqual({ added: 1, skipped: 0, failed: 0 });
    expect(mocks.add).toHaveBeenCalledWith(
      userId,
      [{ address: "10.0.0.1" }],
      expect.objectContaining({ tags: ["a b"], credentialId: 5 }),
    );
    mocks.permissions.delete("hosts.create");
    expect((await add({ addresses: ["10.0.0.1"] })).status).toBe(403);
  });
});

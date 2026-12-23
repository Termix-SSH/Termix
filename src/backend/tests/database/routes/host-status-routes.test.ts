import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";

const state = vi.hoisted(() => ({
  settings: {} as Record<string, string>,
  locked: false,
  accessible: new Set<number>([1, 2]),
  statuses: new Map<number, { status: string; lastChecked: string }>(),
}));

const service = vi.hoisted(() => ({
  available: vi.fn(() => true),
  statusesFor: vi.fn(),
  get: vi.fn(),
  check: vi.fn(),
  refresh: vi.fn(),
  getIntervalSeconds: vi.fn(),
  setIntervalSeconds: vi.fn(),
}));

vi.mock("../../../logging/logger.js", () => ({
  sshLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../crypto/data-crypto.js", () => ({
  DataCrypto: { getUserDataKey: () => (state.locked ? null : "key") },
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      filterAccessibleHostIds: async (_user: string, ids: number[]) =>
        new Set(ids.filter((id) => state.accessible.has(id))),
      canAccessHost: async (_user: string, id: number) => ({
        hasAccess: state.accessible.has(id),
      }),
    }),
  },
}));
vi.mock("../../../hosts/host-key-verifier.js", () => ({
  hasHostKeyMismatch: (id: number) => id === 2,
}));
vi.mock("../../../plugins/host-status-provider.js", () => ({
  hostStatus: service,
}));

const { registerHostStatusRoutes, parseStatusHostIds } =
  await import("../../../database/routes/host-status-routes.js");

let server: http.Server | null = null;
let base = "";

async function start(isAdmin = true) {
  const router = express.Router();
  const authenticateJWT: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = "user-1";
    next();
  };
  const requireAdmin: RequestHandler = (_req, res, next) =>
    isAdmin ? next() : void res.status(403).json({ error: "Admin only" });
  registerHostStatusRoutes(router, {
    authenticateJWT,
    requireViewPermission: (_req, _res, next) => next(),
    requireAdmin,
  });
  const app = express();
  app.use(express.json());
  app.use("/host", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function call(method: string, path: string, body?: unknown) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: await response.json(),
  };
}

beforeEach(() => {
  state.settings = {};
  service.getIntervalSeconds.mockResolvedValue(60);
  service.setIntervalSeconds.mockResolvedValue(undefined);
  state.locked = false;
  state.accessible = new Set([1, 2]);
  state.statuses = new Map([
    [1, { status: "online", lastChecked: "t" }],
    [2, { status: "offline", lastChecked: "t" }],
    [3, { status: "offline", lastChecked: "t" }],
  ]);
  service.statusesFor.mockImplementation(async () => state.statuses);
  service.get.mockImplementation(
    (id: number) => state.statuses.get(id) ?? null,
  );
  service.check.mockResolvedValue(null);
  service.available.mockReturnValue(true);
});

afterEach(async () => {
  if (server)
    await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
  vi.clearAllMocks();
});

describe("GET /host/status", () => {
  it("only returns hosts the user can reach", async () => {
    await start();
    const { status, body } = await call("GET", "/host/status");
    expect(status).toBe(200);
    expect(Object.keys(body)).toEqual(["1", "2"]);
    expect(service.statusesFor).toHaveBeenCalledWith("user-1", null);
  });

  it("says when no plugin checks hosts, so clients stop showing Checking", async () => {
    await start();
    expect(
      (await call("GET", "/host/status")).headers.get("x-termix-host-status"),
    ).toBeNull();

    service.available.mockReturnValue(false);
    service.statusesFor.mockResolvedValue(new Map());
    const { status, headers, body } = await call("GET", "/host/status");
    expect(status).toBe(200);
    expect(body).toEqual({});
    expect(headers.get("x-termix-host-status")).toBe("off");
  });

  it("marks a host whose key changed", async () => {
    await start();
    const { body } = await call("GET", "/host/status");
    expect(body["1"].reason).toBeUndefined();
    expect(body["2"]).toEqual({
      status: "offline",
      lastChecked: "t",
      reason: "host_key_changed",
    });
  });

  it("narrows to the requested hosts", async () => {
    await start();
    const { body } = await call("GET", "/host/status?hostIds=2");
    expect(Object.keys(body)).toEqual(["2"]);
    expect(service.statusesFor).toHaveBeenCalledWith("user-1", new Set([2]));
  });

  it("answers 401 while the user's data is locked", async () => {
    await start();
    state.locked = true;
    expect((await call("GET", "/host/status")).status).toBe(401);
  });
});

describe("GET /host/status/:id", () => {
  it("returns one host's status", async () => {
    await start();
    const { status, body } = await call("GET", "/host/status/1");
    expect(status).toBe(200);
    expect(body.status).toBe("online");
  });

  it("hides a host the user cannot reach", async () => {
    await start();
    expect((await call("GET", "/host/status/3")).status).toBe(404);
  });
});

describe("status settings", () => {
  it("reads the default interval", async () => {
    await start();
    expect((await call("GET", "/host/status/settings")).body).toEqual({
      statusCheckInterval: 60,
    });
  });

  it("saves a new interval through the provider", async () => {
    await start();
    const { status } = await call("PUT", "/host/status/settings", {
      statusCheckInterval: 90,
    });
    expect(status).toBe(200);
    expect(service.setIntervalSeconds).toHaveBeenCalledWith(90);
  });

  it("rejects an interval out of range", async () => {
    await start();
    expect(
      (await call("PUT", "/host/status/settings", { statusCheckInterval: 1 }))
        .status,
    ).toBe(400);
  });

  it("is admin only", async () => {
    await start(false);
    expect((await call("GET", "/host/status/settings")).status).toBe(403);
    expect(
      (await call("PUT", "/host/status/settings", { statusCheckInterval: 90 }))
        .status,
    ).toBe(403);
  });
});

describe("POST /host/status/refresh", () => {
  it("restarts the user's checks", async () => {
    await start();
    expect((await call("POST", "/host/status/refresh")).status).toBe(200);
    expect(service.refresh).toHaveBeenCalledWith("user-1");
  });
});

describe("parseStatusHostIds", () => {
  it("tells an unrestricted request from an empty host set", () => {
    expect(parseStatusHostIds(undefined)).toBeNull();
    expect(parseStatusHostIds("")).toEqual(new Set());
  });

  it("keeps only valid positive host ids", () => {
    expect(parseStatusHostIds("7,2,7,-1,nope,1.5")).toEqual(new Set([7, 2]));
  });
});

import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckPlan } from "../../../hosts/check/plan.js";

const mocks = vi.hoisted(() => ({
  access: true,
  grant: undefined as { hostIds: number[] } | undefined,
  plan: null as CheckPlan | null,
  start: vi.fn(),
  read: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("../../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async () => ({ hasAccess: mocks.access }),
    }),
  },
}));
vi.mock("../../../hosts/check/plan.js", () => ({
  planCheck: async () => mocks.plan,
}));
vi.mock("../../../hosts/check/runs.js", () => ({
  startCheck: mocks.start,
  readCheck: mocks.read,
  stopCheck: mocks.stop,
}));

const { registerHostCheckRoutes } =
  await import("../../../hosts/routes/host-check-routes.js");
const { clearConnectPolicies, provideConnectPolicy } =
  await import("../../../hosts/connect-policy.js");
const { resetRateLimits } = await import("../../../http/rate-limit.js");

const app = express();
app.use(express.json());
const router = express.Router();
registerHostCheckRoutes(router, {
  authenticateJWT: (req, _res, next) => {
    Object.assign(req, { userId: "u1", apiKeyGrant: mocks.grant });
    next();
  },
  requireViewPermission: (_req, _res, next) => next(),
  requireDataAccess: (_req, _res, next) => next(),
});
app.use(router);

const URL = "/db/host/5/check";

beforeEach(() => {
  resetRateLimits();
  clearConnectPolicies();
  mocks.access = true;
  mocks.grant = undefined;
  mocks.plan = {
    protocol: "ssh",
    hidden: false,
    knock: false,
    noPorts: false,
    jumpMissing: false,
    direct: [{ target: "host", host: "a", visible: true, ports: [] }],
    behind: null,
  };
  mocks.start.mockReset().mockReturnValue({ id: "r1", state: "running" });
  mocks.read.mockReset().mockReturnValue(null);
  mocks.stop.mockReset().mockReturnValue(true);
});

describe("connection check routes", () => {
  it("starts, reads and stops a check", async () => {
    const started = await request(app).post(URL).expect(202);
    expect(started.body).toMatchObject({ id: "r1" });
    expect(mocks.start).toHaveBeenCalledWith("u1", 5, "base", mocks.plan);
    mocks.read.mockReturnValue({ id: "r1", state: "done" });
    await request(app).get(`${URL}?run=r1`).expect(200);
    expect(mocks.read).toHaveBeenCalledWith("u1", 5, "r1");
    await request(app).delete(`${URL}?run=r1`).expect(200, { stopped: true });
    mocks.read.mockReturnValue(null);
    await request(app).get(`${URL}?run=r0`).expect(410);
  });

  it("takes no target from the request", async () => {
    await request(app).post(URL).send({ ip: "10.0.0.9", port: 1 }).expect(202);
    expect(mocks.start).toHaveBeenCalledWith("u1", 5, "base", mocks.plan);
  });

  it("answers 404 without access, or outside an API key's hosts", async () => {
    const all = async () => {
      await request(app).post(URL).expect(404);
      await request(app).get(`${URL}?run=r1`).expect(404);
      await request(app).delete(`${URL}?run=r1`).expect(404);
    };
    mocks.access = false;
    await all();
    mocks.access = true;
    mocks.grant = { hostIds: [6] };
    await all();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "x", "1.5"])("answers 404 for host id %s", async (id) => {
    await request(app).post(`/db/host/${id}/check`).expect(404);
  });

  it("refuses an unknown part", async () => {
    await request(app).post(URL).send({ part: "scan" }).expect(400);
  });

  it("keeps the path from someone who may not see the address", async () => {
    mocks.plan!.direct[0].visible = false;
    await request(app).post(URL).send({ part: "path" }).expect(403);
    await request(app).post(URL).send({ part: "base" }).expect(202);
  });

  it("follows a connect policy", async () => {
    provideConnectPolicy("p", {
      check: async () => ({ decision: "deny", reason: "Not at night" }),
    });
    const res = await request(app).post(URL);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Not at night");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("stops at 30 in ten minutes", async () => {
    for (let i = 0; i < 30; i++) await request(app).post(URL).expect(202);
    const res = await request(app).post(URL);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe("RATE_LIMITED");
  });
});

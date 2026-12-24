import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";

const m = vi.hoisted(() => ({
  credential: null as Record<string, unknown> | null,
  health: vi.fn(async (_userId: string) => ({ "1": { warnings: ["dsa"] } })),
  test: vi.fn(async () => ({ ok: true })),
}));

vi.mock("../../../logging/logger.js", () => ({
  authLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../credentials/routes/guards.js", () => {
  const pass: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId =
      (req.headers["x-user"] as string) ?? "u1";
    next();
  };
  return {
    authenticateJWT: pass,
    requireDataAccess: pass,
    permissionManager: { requirePermission: () => pass },
  };
});
vi.mock("../../../hosts/usable-credential.js", () => ({
  findUsableCredential: async () => m.credential,
}));
vi.mock("../../../credentials/credential-health.js", () => ({
  credentialHealthFor: m.health,
}));
vi.mock("../../../hosts/connect/test-connection.js", () => {
  class TestHostNotFoundError extends Error {}
  return { TestHostNotFoundError, testSavedLoginOnHost: m.test };
});

const { registerCredentialHealthRoutes } =
  await import("../../../credentials/routes/credential-health-routes.js");
const { TestHostNotFoundError } =
  await import("../../../hosts/connect/test-connection.js");

let server: http.Server;
let base = "";

beforeEach(async () => {
  m.credential = { id: 1, username: "root" };
  m.health.mockClear();
  m.test.mockReset().mockResolvedValue({ ok: true });
  const router = express.Router();
  registerCredentialHealthRoutes(router);
  const app = express();
  app.use("/cred", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const test = (path: string, user: string) =>
  fetch(`${base}/cred${path}`, {
    method: "POST",
    headers: { "x-user": user },
  });

describe("credential health routes", () => {
  it("checks only the caller's own data", async () => {
    const response = await fetch(`${base}/cred/health`, {
      headers: { "x-user": "u7" },
    });
    expect(await response.json()).toEqual({ "1": { warnings: ["dsa"] } });
    expect(m.health).toHaveBeenCalledWith("u7");
  });

  it("tests a usable credential on a host", async () => {
    const response = await test("/1/test/2", "a");
    expect(await response.json()).toEqual({ ok: true });
    expect(m.test).toHaveBeenCalledWith("a", 2, { id: 1, username: "root" });
  });

  it("answers 404 for a credential or host that is not the caller's", async () => {
    m.credential = null;
    expect((await test("/1/test/2", "b")).status).toBe(404);
    m.credential = { id: 1 };
    m.test.mockRejectedValue(new TestHostNotFoundError());
    expect((await test("/1/test/2", "b")).status).toBe(404);
  });

  it("hides error text and limits how often it runs", async () => {
    m.test.mockRejectedValue(new Error("secret detail"));
    const failed = await test("/1/test/2", "c");
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("secret detail");

    m.test.mockResolvedValue({ ok: true });
    for (let i = 0; i < 9; i++) await test("/1/test/2", "c");
    const limited = await test("/1/test/2", "c");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  });
});

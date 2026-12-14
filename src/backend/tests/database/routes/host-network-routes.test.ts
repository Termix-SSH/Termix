import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";

const m = vi.hoisted(() => ({
  proxyError: null as Error | null,
}));

vi.mock("../../../utils/logger.js", () => ({
  sshLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../utils/proxy-helper.js", () => ({
  testProxyConnectivity: async () => {
    if (m.proxyError) throw m.proxyError;
    return { success: true };
  },
}));

const { registerHostNetworkRoutes } =
  await import("../../../database/routes/host-network-routes.js");

const pass: RequestHandler = (_req, _res, next) => next();
let server: http.Server | null = null;
let base = "";

beforeEach(async () => {
  m.proxyError = null;
  const router = express.Router();
  const auth: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = "u1";
    next();
  };
  registerHostNetworkRoutes(router, {
    authenticateJWT: auth,
    requireViewPermission: pass,
    requireDataAccess: pass,
  });
  const app = express();
  app.use(express.json());
  app.use("/host", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server!.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = null;
});

async function post(path: string, body: unknown) {
  const response = await fetch(`${base}/host${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

describe("proxy test", () => {
  it("answers a failure with a plain label, not the error text", async () => {
    m.proxyError = new Error("connect ECONNREFUSED 10.9.8.7:1080 inner detail");
    const res = await post("/db/proxy/test", {
      singleProxy: { host: "p", port: 1080 },
    });
    expect(res.status).toBe(500);
    expect(res.text).not.toContain("10.9.8.7");
    expect(JSON.parse(res.text).error).toBe("Proxy test failed");
  });

  it("needs a proxy", async () => {
    expect((await post("/db/proxy/test", {})).status).toBe(400);
  });
});

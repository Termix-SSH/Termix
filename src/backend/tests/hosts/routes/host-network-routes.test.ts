import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { type RequestHandler } from "express";

const m = vi.hoisted(() => ({
  proxyError: null as Error | null,
  testError: null as Error | null,
  notFound: false,
  calls: [] as Array<{ hostId: number | null; input: unknown }>,
}));

vi.mock("../../../logging/logger.js", () => ({
  sshLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../network/proxy-helper.js", () => ({
  testProxyConnectivity: async () => {
    if (m.proxyError) throw m.proxyError;
    return { success: true };
  },
}));
vi.mock("../../../hosts/connect/test-connection.js", () => {
  class TestHostNotFoundError extends Error {}
  return {
    TestHostNotFoundError,
    testHostConnection: async (
      _userId: string,
      hostId: number | null,
      input: unknown,
    ) => {
      m.calls.push({ hostId, input });
      if (m.notFound) throw new TestHostNotFoundError("gone");
      if (m.testError) throw m.testError;
      return { ok: false, reason: "auth" };
    },
  };
});

const { registerHostNetworkRoutes } =
  await import("../../../hosts/routes/host-network-routes.js");

const pass: RequestHandler = (_req, _res, next) => next();
let server: http.Server | null = null;
let base = "";

beforeEach(async () => {
  m.proxyError = null;
  m.testError = null;
  m.notFound = false;
  m.calls = [];
  const router = express.Router();
  const auth: RequestHandler = (req, _res, next) => {
    (req as unknown as { userId: string }).userId = "u1";
    next();
  };
  registerHostNetworkRoutes(router, {
    authenticateJWT: auth,
    requireViewPermission: pass,
    requireDataAccess: pass,
    requireCreatePermission: pass,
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

  it("refuses values of the wrong shape and very long chains", async () => {
    const proxy = { host: "p", port: 1080 };
    for (const body of [
      { singleProxy: "p:1080" },
      { singleProxy: { host: ["p"], port: 1080 } },
      { singleProxy: { host: "p", port: 70000 } },
      { singleProxy: { ...proxy, username: { a: 1 } } },
      { proxyChain: [proxy, null] },
      { proxyChain: Array(11).fill(proxy) },
      { singleProxy: proxy, testTarget: { host: "t" } },
    ]) {
      expect((await post("/db/proxy/test", body)).status).toBe(400);
    }
    const good = { proxyChain: [proxy, proxy], testTarget: proxy };
    expect((await post("/db/proxy/test", good)).status).toBe(200);
  });
});

describe("host test", () => {
  it("needs an address for a host that is not saved", async () => {
    expect((await post("/db/host/test", { ip: " " })).status).toBe(400);
    expect(m.calls).toEqual([]);
  });

  it("tests an unsaved host and a saved one", async () => {
    const res = await post("/db/host/test", { ip: "10.0.0.1" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual({ ok: false, reason: "auth" });
    await post("/db/host/7/test", {});
    expect(m.calls.map((call) => call.hostId)).toEqual([null, 7]);
  });

  it("refuses a bad id and a host the user cannot see", async () => {
    expect((await post("/db/host/abc/test", {})).status).toBe(400);
    m.notFound = true;
    expect((await post("/db/host/7/test", {})).status).toBe(404);
  });

  it("never sends error text on a failure", async () => {
    m.testError = new Error("secret inner detail");
    const res = await post("/db/host/7/test", {});
    expect(res.status).toBe(500);
    expect(res.text).not.toContain("secret inner detail");
  });
});

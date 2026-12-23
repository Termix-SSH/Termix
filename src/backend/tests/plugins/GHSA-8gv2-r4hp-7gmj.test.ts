/** GHSA-8gv2-r4hp-7gmj: a token in a public plugin path must not reach the log. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

const state = vi.hoisted(() => ({
  validToken: "valid-token",
  userId: "user-1",
  granted: new Set<string>(["network:serve"]),
}));

vi.mock("../../logging/logger.js", () => ({
  pluginLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
  databaseLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () =>
        (
          req: express.Request,
          res: express.Response,
          next: express.NextFunction,
        ) => {
          const header = req.headers.authorization;
          const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
          if (token !== state.validToken && token !== "frame-token") {
            res.status(401).json({ error: "Unauthorized" });
            return;
          }
          const authReq = req as express.Request & {
            userId?: string;
            frameToken?: boolean;
          };
          authReq.userId = state.userId;
          if (token === "frame-token") authReq.frameToken = true;
          next();
        },
    }),
  },
}));

vi.mock("../../plugins/permissions.js", () => ({
  hasCapability: async (
    _pluginId: string,
    capability: string,
    declared: readonly string[],
  ) => declared.includes(capability) && state.granted.has(capability),
}));

vi.mock("../../audit/audit-logger.js", () => ({ logAudit: vi.fn() }));

const http = await import("../../plugins/http.js");
const { mountPluginApi } =
  await import("../../database/routes/plugin-api-routes.js");

function manifest(overrides: Record<string, unknown> = {}) {
  return {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.0.0",
    capabilities: ["network:serve"],
    ...overrides,
  } as never;
}

let server: Server | null = null;

async function startServer(): Promise<string> {
  const app = express();
  // The same mount database.ts uses. It used to put core auth in front of the
  // whole prefix, which made every public plugin route unreachable.
  mountPluginApi(app);

  return new Promise((resolve) => {
    server = app.listen(0, "127.0.0.1", () => {
      const { port } = server!.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

beforeEach(() => {
  http.resetPluginHttp();
  state.granted = new Set(["network:serve"]);
});

afterEach(async () => {
  if (server) {
    await new Promise((resolve) => server!.close(() => resolve(undefined)));
    server = null;
  }
  http.resetPluginHttp();
});

describe("GHSA-8gv2-r4hp-7gmj", () => {
  it("logs the declared public route, never a secret in the path", async () => {
    const { pluginLogger } = await import("../../logging/logger.js");
    const router = http.createPluginRouter({
      manifest: manifest(),
      options: { public: ["/web/*"] },
      reportError: () => {},
    });
    router.use("/web", (_req, res) => res.json({ ok: true }));

    const base = await startServer();
    const secret = "s3cr3t-ticket-value";
    const res = await fetch(
      `${base}/plugin-api/sample-plugin/web/${secret}/page.html`,
    );
    expect(res.status).toBe(200);
    const lines = vi
      .mocked(pluginLogger.info)
      .mock.calls.map(([text]) => String(text));
    expect(lines).toContain("Unauthenticated request to sample-plugin/web/*");
    expect(lines.some((line) => line.includes(secret))).toBe(false);
  });
});

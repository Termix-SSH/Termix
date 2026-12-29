/**
 * The 2.8 login URL the phone app still calls. It forwards to the login
 * pipeline and, with single sign-on off, starts nothing.
 */

import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../logging/logger.js", () => {
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return { authLogger: log, databaseLogger: log, logger: log };
});
vi.mock("../../../auth/builtin-login-methods.js", () => ({
  ensureCoreLoginProviders: () => {},
}));
vi.mock("../../../auth/trusted-proxy-auth.js", () => ({
  isTrustedProxyAuthEnabled: () => false,
}));

const { registerAuthCompatRoutes } =
  await import("../../../auth/routes/auth-compat-routes.js");
const { registerLoginMethod, resetAuthRegistryForTests } =
  await import("../../../auth/registry.js");

let server: http.Server;
let base: string;

beforeEach(async () => {
  resetAuthRegistryForTests();
  const router = express.Router();
  router.use(express.json());
  registerAuthCompatRoutes(router);
  const app = express();
  app.use("/users", router);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function get(path: string) {
  return fetch(`${base}${path}`, { redirect: "manual" });
}

function registerSso() {
  return registerLoginMethod({
    id: "oidc",
    pluginId: "sso",
    labelKey: "loginWithSso",
    kind: "redirect",
    external: true,
    describe: async () => [
      { id: "3", label: "Keycloak", enabled: true, type: "oidc" },
    ],
    start: async (_request, instanceId) => ({
      redirectUrl: `https://idp.example/auth?provider=${instanceId}`,
    }),
  });
}

describe("the old client route", () => {
  it("starts an SSO login through the oidc method", async () => {
    registerSso();
    const response = await get("/users/oidc/authorize?providerId=3");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      auth_url: "https://idp.example/auth?provider=3",
    });
  });

  it("answers 404 once the method is gone", async () => {
    const dispose = registerSso();
    dispose();
    expect((await get("/users/oidc/authorize?providerId=3")).status).toBe(404);
  });
});

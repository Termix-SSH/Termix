/**
 * A redirect login that returns to the mobile app's scheme never puts the
 * session in the URL. It hands back a one-time code bound to the app's
 * challenge, which only the app holding the secret can redeem.
 */

import crypto from "crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthState,
  fakeAuthManager,
  fakeRequest,
  fakeResponse,
  type AuthState,
} from "./auth-test-helpers.js";

const h = vi.hoisted(() => ({
  state: null as unknown as AuthState,
  manager: null as unknown as ReturnType<
    typeof import("./auth-test-helpers.js").fakeAuthManager
  >,
  trustedProxy: false,
}));

vi.mock("../../database/repositories/factory.js", async () => {
  const helpers = await import("./auth-test-helpers.js");
  const names = Object.keys(helpers.fakeFactory(helpers.createAuthState()));
  return Object.fromEntries(
    names.map((name) => [
      name,
      (...args: unknown[]) =>
        (
          helpers.fakeFactory(h.state) as Record<
            string,
            (...a: unknown[]) => unknown
          >
        )[name](...args),
    ]),
  );
});
vi.mock("../../utils/auth-manager.js", () => ({
  AuthManager: { getInstance: () => h.manager },
}));
vi.mock("../../utils/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    h.state.audits.push(entry);
  },
  getRequestMeta: () => ({ ipAddress: "10.0.0.1", userAgent: "test" }),
}));
vi.mock("../../hosts/internal-events.js", () => ({
  emitInternalEvent: vi.fn(),
}));
vi.mock("../../utils/logger.js", () => {
  const log = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    debug: vi.fn(),
  };
  return {
    authLogger: log,
    databaseLogger: log,
    sshLogger: log,
    logger: log,
    systemLogger: log,
  };
});
vi.mock("../../utils/database-save-trigger.js", () => ({
  DatabaseSaveTrigger: { forceSave: vi.fn(async () => {}) },
}));
vi.mock("../../utils/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ invalidateUserPermissionCache: vi.fn() }),
  },
}));
vi.mock("../../utils/trusted-proxy-auth.js", () => ({
  isTrustedProxyAuthEnabled: () => h.trustedProxy,
}));
vi.mock("../../utils/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: {
    getInstance: () => ({ snapshotForUserRoles: async () => {} }),
  },
}));
vi.mock("../../utils/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: {
    getInstance: () => ({ snapshotForUserRoles: async () => {} }),
  },
}));

const { respondWithRedirectLogin } =
  await import("../../auth/login-pipeline.js");
const { startRedirectLogin } =
  await import("../../database/routes/auth-routes.js");
const { registerLoginMethod } = await import("../../auth/registry.js");
const { redeemAppHandoff, clearAppHandoffs } =
  await import("../../auth/app-handoff.js");
const { isExternalTokenCallback } =
  await import("../../utils/external-login-callback.js");

const VERIFIER = "v".repeat(64);
const CHALLENGE = crypto
  .createHash("sha256")
  .update(VERIFIER)
  .digest("base64url");

const identity = {
  kind: "external" as const,
  provider: "3",
  subject: "sub-1",
  name: "Alice",
};

beforeEach(() => {
  h.state = createAuthState();
  h.manager = fakeAuthManager(h.state);
  h.trustedProxy = false;
  clearAppHandoffs();
});

afterEach(() => {
  vi.clearAllMocks();
});

async function finish(returnTo: string) {
  const res = fakeResponse();
  await respondWithRedirectLogin(
    fakeRequest() as never,
    res as never,
    { ...identity, returnTo },
    { methodId: "oidc", rememberMe: false },
    isExternalTokenCallback,
  );
  return new URL(res.redirectedTo!);
}

describe("GHSA-26mp-29jf-g3pw", () => {
  it("never puts the session on a mobile callback", async () => {
    const url = await finish("termix-mobile://oidc-callback");
    expect(url.searchParams.get("token")).toBeNull();
    expect(url.searchParams.get("code")).toBeNull();
    expect(url.searchParams.get("error")).toBe("app_update_required");
  });

  it("answers a bound mobile callback with a code only the app can redeem", async () => {
    const url = await finish(
      `termix-mobile://oidc-callback?tmx_challenge=${CHALLENGE}`,
    );
    expect(url.searchParams.get("token")).toBeNull();
    expect(url.searchParams.get("tmx_challenge")).toBeNull();
    const code = url.searchParams.get("code");
    expect(code).toBeTruthy();
    expect(redeemAppHandoff(code, "w".repeat(64))).toBeNull();
    const again = await finish(
      `termix-mobile://oidc-callback?tmx_challenge=${CHALLENGE}`,
    );
    expect(redeemAppHandoff(again.searchParams.get("code"), VERIFIER)).toMatch(
      /^jwt-/,
    );
  });

  it("binds the challenge from the start request to the mobile callback", async () => {
    let seen: Record<string, unknown> = {};
    const dispose = registerLoginMethod({
      id: "ghsa-sso",
      pluginId: "ghsa",
      labelKey: "ghsa:label",
      kind: "redirect",
      start: async (req: { query: Record<string, unknown> }) => {
        seen = req.query;
        return { redirectUrl: "https://idp.example/auth" };
      },
    } as never);
    try {
      const res = fakeResponse();
      await startRedirectLogin(
        fakeRequest({
          query: { appCallbackUrl: "termix-mobile://oidc-callback" },
          headers: { "x-termix-app-challenge": CHALLENGE },
        }) as never,
        res as never,
        "ghsa-sso",
        null,
      );
      const callback = new URL(String(seen.appCallbackUrl));
      expect(callback.searchParams.get("tmx_challenge")).toBe(CHALLENGE);
    } finally {
      dispose();
    }
  });
});

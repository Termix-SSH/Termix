/**
 * The feature on real settings and key-value rows: what a 26.12 server saved
 * keeps applying, and every rule reaches the login and connect checks.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestSqliteDatabase } from "../../database/repositories/test-support.js";
import type { DatabaseContext } from "../../../database/repositories/database-context.js";

const h = vi.hoisted(() => ({
  context: null as DatabaseContext | null,
  embedded: false,
  fail: false,
}));

vi.mock("../../../database/repositories/factory.js", async () => {
  const { PluginSettingsRepository } =
    await import("../../../database/repositories/plugin-settings-repository.js");
  const { PluginStorageRepository } =
    await import("../../../database/repositories/plugin-storage-repository.js");
  const { SettingsRepository } =
    await import("../../../database/repositories/settings-repository.js");
  return {
    createCurrentPluginSettingsRepository: () => {
      if (h.fail) throw new Error("database is gone");
      return new PluginSettingsRepository(h.context!);
    },
    createCurrentPluginStorageRepository: () =>
      new PluginStorageRepository(h.context!),
    createCurrentSettingsRepository: () => new SettingsRepository(h.context!),
    createCurrentPluginPermissionGrantRepository: () => ({
      listByPlugin: async () =>
        manifest.capabilities.map((capability) => ({ capability })),
    }),
  };
});
vi.mock("../../../auth/core-auth.js", () => ({
  isSecondFactorAfterExternalLoginEnabled: () => afterExternal,
}));
vi.mock("../../../http/embedded-host.js", () => ({
  isEmbeddedBackend: () => h.embedded,
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: vi.fn(async () => {}),
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({}),
}));
vi.mock("../../../database/db/connection.js", () => ({ getDb: vi.fn() }));

import { emitInternalEvent } from "../../../hosts/internal-events.js";
import { manifest } from "../../../features/login-security/manifest.js";
import { mergeSavedRules } from "../../../features/login-security/upgrade.js";
import { start } from "../../../features/login-security/index.js";
import {
  clearAuthPolicies,
  evaluateAuthPolicy,
  hasAuthPolicies,
  rememberDeviceAllowed,
  setLoginRulesCheck,
} from "../../../auth/policy.js";
import {
  assertConnectAllowed,
  clearConnectPolicies,
} from "../../../hosts/connect-policy.js";
import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { PluginSettingsRepository } from "../../../database/repositories/plugin-settings-repository.js";
import { PluginStorageRepository } from "../../../database/repositories/plugin-storage-repository.js";
import { SettingsRepository } from "../../../database/repositories/settings-repository.js";

const ID = "login-security";
let afterExternal = false;
let adapter: TestSqliteDatabase;
let server: FeatureServer | null = null;

const settings = () => new PluginSettingsRepository(h.context!);
const core = () => new SettingsRepository(h.context!);
const saved = async (key: string, owner = ID) => {
  const row = await settings().get(owner, "admin", null, key);
  return row?.value == null ? undefined : JSON.parse(row.value);
};
const save = (key: string, value: unknown, owner = ID) =>
  settings().set(owner, "admin", null, key, JSON.stringify(value));

const login = (external = false) => ({
  userId: "u1",
  methodId: external ? "ldap" : "password",
  external,
  deviceType: "web" as const,
  trustedDevice: false,
  mfaSatisfied: false,
  secondFactors: [],
});
const connect = (over: Record<string, unknown> = {}) => ({
  userId: "u1",
  hostId: 1,
  protocol: "ssh",
  purpose: "terminal",
  profile: "interactive",
  interactive: true,
  origin: "core",
  ...over,
});

async function run(options: { pluginWasOff?: boolean } = {}) {
  server = await startFeature({
    manifest,
    load: async () => ({ start }),
    coreServices: true,
    ...options,
  });
  return server;
}

beforeEach(async () => {
  adapter = new TestSqliteDatabase();
  h.context = await adapter.connect();
  h.embedded = false;
  h.fail = false;
  afterExternal = false;
  for (const id of [ID, "totp"]) {
    await adapter.exec(
      `INSERT INTO plugins (id, name, version, manifest_json) VALUES ('${id}', '${id}', '1.0.0', '{}')`,
    );
  }
});

afterEach(async () => {
  await server?.close();
  server = null;
  clearAuthPolicies();
  clearConnectPolicies();
  await adapter.close();
});

describe("after an upgrade from 26.12", () => {
  it("folds the longest session into the session length, stricter wins", async () => {
    await save("maxSessionHours", 8);
    await run();
    expect(await core().get("session_timeout_hours")).toBe("8");
    expect(await saved("limitRemembered")).toBe(true);
    expect(await saved("maxSessionHours")).toBeUndefined();
    expect((await evaluateAuthPolicy(login())).maxSessionSeconds).toBe(
      8 * 3600,
    );
  });

  it("keeps a shorter session length and still ends remembered sign-ins", async () => {
    await core().set("session_timeout_hours", "4");
    await save("maxSessionHours", 48);
    await run();
    expect(await core().get("session_timeout_hours")).toBe("4");
    expect((await evaluateAuthPolicy(login(true))).maxSessionSeconds).toBe(
      4 * 3600,
    );
  });

  it("leaves the session length alone when no limit was set", async () => {
    await save("maxSessionHours", 0);
    await run();
    expect(await core().get("session_timeout_hours")).toBeNull();
    expect((await evaluateAuthPolicy(login())).maxSessionSeconds).toBeNull();
  });

  it("keeps the idle time, remember me, second factor and connect rules", async () => {
    await save("idleTimeoutMinutes", 20);
    await save("rememberDevice", false);
    await save("secondFactor", "always");
    await save("connectFactor", "marked");
    await save("connectFactorMinutes", 5);
    await settings().set(ID, "host", "1", "requireConnectFactor", "true");
    await run();
    expect(await evaluateAuthPolicy(login())).toEqual({
      allowRememberDevice: false,
      maxSessionSeconds: null,
      idleTimeoutSeconds: 1200,
      secondFactor: "always",
    });
    expect(await rememberDeviceAllowed()).toBe(false);
    await expect(assertConnectAllowed(connect())).rejects.toMatchObject({
      requestTab: "connect-verify",
    });
    await assertConnectAllowed(connect({ hostId: 2 }));
    expect(await saved("connectFactorMinutes")).toBe(5);
  });

  it("carries also for single sign-on into the core setting", async () => {
    await save("secondFactor", "new-device");
    await save("applyToExternal", true);
    await run();
    expect(await core().get("second_factor_after_external_login")).toBe("true");
    expect(await saved("applyToExternal")).toBeUndefined();
  });

  it("does not turn factors on for SSO when the rule was off", async () => {
    await save("applyToExternal", true);
    await run();
    expect(await core().get("second_factor_after_external_login")).toBeNull();
  });

  it("merges the beta's two-step rule, stricter wins", async () => {
    await save("secondFactor", "new-device");
    await save("requireSecondFactor", "always", "totp");
    await run();
    expect(await saved("secondFactor")).toBe("always");
    expect(await saved("requireSecondFactor", "totp")).toBeUndefined();
  });

  it("never weakens the saved rule with the beta's", async () => {
    await save("secondFactor", "always");
    await save("requireSecondFactor", "new-device", "totp");
    await run();
    expect(await saved("secondFactor")).toBe("always");
  });

  it("keeps the new device alert on where the plugin sent it", async () => {
    await new PluginStorageRepository(h.context!).set(ID, "devices:u1", "[]");
    await run();
    expect(await saved("newDeviceNotice")).toBe(true);
  });

  it("respects an admin who turned the alert off", async () => {
    await new PluginStorageRepository(h.context!).set(ID, "devices:u1", "[]");
    await save("newDeviceNotice", false);
    await run();
    expect(await saved("newDeviceNotice")).toBe(false);
  });

  it("starts no rule of a plugin that was turned off", async () => {
    await save("idleTimeoutMinutes", 5);
    await save("maxSessionHours", 1);
    await save("secondFactor", "always");
    await save("applyToExternal", true);
    await save("connectFactor", "all");
    await new PluginStorageRepository(h.context!).set(ID, "devices:u1", "[]");
    const { ctx } = await run({ pluginWasOff: true });
    expect(await evaluateAuthPolicy(login())).toEqual({
      allowRememberDevice: true,
      maxSessionSeconds: null,
      idleTimeoutSeconds: null,
      secondFactor: null,
    });
    await assertConnectAllowed(connect());
    expect(await core().get("session_timeout_hours")).toBeNull();
    expect(await saved("newDeviceNotice")).toBe(false);
    expect(await ctx.pluginWasOff.get()).toBe(false);
  });

  it("changes nothing on a second start", async () => {
    await save("maxSessionHours", 8);
    await mergeSavedRules({ pluginWasOff: false });
    await core().set("session_timeout_hours", "100");
    await save("limitRemembered", false);
    await mergeSavedRules({ pluginWasOff: false });
    expect(await core().get("session_timeout_hours")).toBe("100");
    expect(await saved("limitRemembered")).toBe(false);
  });
});

describe("the running rules", () => {
  it("are all off on a new server", async () => {
    await run();
    expect(await evaluateAuthPolicy(login())).toEqual({
      allowRememberDevice: true,
      maxSessionSeconds: null,
      idleTimeoutSeconds: null,
      secondFactor: null,
    });
    expect(await rememberDeviceAllowed()).toBe(true);
    await assertConnectAllowed(connect());
    expect((await server!.request("GET", "/policy")).body).toEqual({
      idleTimeoutMinutes: 0,
      connectFactor: "off",
      newDeviceNotice: false,
    });
  });

  it("follow a change right away", async () => {
    await run();
    await save("secondFactor", "always");
    await save("idleTimeoutMinutes", 10);
    expect((await evaluateAuthPolicy(login())).secondFactor).toBe("always");
    expect((await evaluateAuthPolicy(login(true))).secondFactor).toBeNull();
    afterExternal = true;
    expect((await evaluateAuthPolicy(login(true))).secondFactor).toBe("always");
    expect((await server!.request("GET", "/policy")).body).toEqual({
      idleTimeoutMinutes: 10,
      connectFactor: "off",
      newDeviceNotice: false,
    });
    expect((await server!.request("POST", "/activity")).status).toBe(204);
  });

  it("ask before any host, but not for background work", async () => {
    await run();
    await save("connectFactor", "all");
    await expect(assertConnectAllowed(connect())).rejects.toMatchObject({
      code: "access-required",
      requestKind: "verify",
    });
    await assertConnectAllowed(
      connect({ interactive: false, profile: "background" }),
    );
  });

  it("refuse logins and connects when they can't be read", async () => {
    await run();
    h.fail = true;
    await expect(evaluateAuthPolicy(login())).rejects.toMatchObject({
      status: 503,
    });
    expect(await rememberDeviceAllowed()).toBe(false);
    await expect(assertConnectAllowed(connect())).rejects.toMatchObject({
      code: "access-denied",
    });
  });

  it("tell a person about a new device, once the notice is on", async () => {
    await run();
    const signIn = (deviceInfo: string) =>
      emitInternalEvent("user_login", "u1", undefined, {
        username: "alice",
        ipAddress: "10.0.0.1",
        deviceType: "web",
        deviceInfo,
      });
    const stored = () =>
      new PluginStorageRepository(h.context!).get(ID, "devices:u1");
    signIn("Firefox on Linux");
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await stored()).toBeNull();

    await save("newDeviceNotice", true);
    signIn("Firefox on Linux");
    await vi.waitFor(async () => expect(await stored()).not.toBeNull());
    expect(server!.notifications).toHaveLength(0);
    signIn("Chrome on Windows");
    await vi.waitFor(() => expect(server!.notifications).toHaveLength(1));
    expect(server!.notifications[0]).toMatchObject({
      audience: { userId: "u1" },
      category: "login-security.new_device",
    });
  });
});

describe("the local desktop app", () => {
  it("has no login rules at all", async () => {
    h.embedded = true;
    await save("idleTimeoutMinutes", 5);
    await save("connectFactor", "all");
    await run();
    expect(hasAuthPolicies()).toBe(false);
    await assertConnectAllowed(connect());
    expect((await server!.request("GET", "/policy")).body).toEqual({
      idleTimeoutMinutes: 0,
      connectFactor: "off",
      newDeviceNotice: false,
    });
  });
});

describe("before the rules have started", () => {
  it("waits, then refuses a login or connect without them", async () => {
    setLoginRulesCheck(async () => false);
    await expect(evaluateAuthPolicy(login())).rejects.toMatchObject({
      status: 503,
    });
    await expect(assertConnectAllowed(connect())).rejects.toMatchObject({
      code: "access-denied",
    });
    await assertConnectAllowed(connect({ interactive: false }));
    setLoginRulesCheck(async () => true);
    expect((await evaluateAuthPolicy(login())).secondFactor).toBeNull();
  });
});

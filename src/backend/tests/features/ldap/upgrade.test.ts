/**
 * A server that ran the LDAP plugin on 26.12: its directory, sealed bind
 * password and linked accounts carry on, and a person lands in the account
 * they had.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthState,
  type AuthState,
} from "../../auth/auth-test-helpers.js";

const h = vi.hoisted(() => ({ state: null as unknown as AuthState }));

vi.mock("../../../utils/system-crypto.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockSystemCrypto),
);
vi.mock("../../../database/repositories/factory.js", async () => {
  const harness = await import("../../fixtures/feature-harness.js");
  const auth = await import("../../auth/auth-test-helpers.js");
  const names = Object.keys(auth.fakeFactory(auth.createAuthState()));
  return {
    ...Object.fromEntries(
      names.map((name) => [
        name,
        () =>
          (auth.fakeFactory(h.state) as Record<string, () => unknown>)[name](),
      ]),
    ),
    createCurrentPluginPermissionGrantRepository:
      harness.mockRepositoryFactory
        .createCurrentPluginPermissionGrantRepository,
  };
});
vi.mock("../../../utils/login-rate-limiter.js", () =>
  import("../../fixtures/feature-harness.js").then(
    (m) => m.mockLoginRateLimiter,
  ),
);
vi.mock("../../../utils/audit-logger.js", () =>
  import("../../fixtures/feature-harness.js").then((m) => m.mockAuditLogger),
);
vi.mock("../../../database/db/index.js", () => ({ getDb: vi.fn() }));
vi.mock("../../../auth/admin-status.js", () => ({
  afterAdminStatusChange: vi.fn(async () => {}),
}));

import {
  startFeature,
  type FeatureServer,
} from "../../fixtures/feature-harness.js";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { getDb } from "../../../database/db/index.js";
import { findOrProvisionExternalUser } from "../../../auth/provisioning.js";
import { getLoginMethod } from "../../../auth/registry.js";
import { manifest } from "../../../features/ldap/manifest.js";
import { migrations } from "../../../features/ldap/migrations.js";
import { checksum } from "../../../plugins/migrations.js";
import { sealForPlugin } from "../../../plugins/plugin-seal.js";
import { startDirectory, type FakeDirectory } from "./fake-directory.js";
import { BOB, configFor, group, SERVICE } from "./helpers.js";

let directory: FakeDirectory;
let server: FeatureServer | null = null;

beforeEach(async () => {
  h.state = createAuthState();
  directory = await startDirectory({
    entries: [SERVICE, BOB, group("admins", BOB.dn)],
  });
});

afterEach(async () => {
  await server?.close();
  server = null;
  await directory.close();
});

/** Starts the feature on the tables and rows the plugin left behind. */
async function upgrade(pluginWasOff = false) {
  const sealed = await sealForPlugin("ldap", "svc");
  const config = { ...configFor(directory.port), bindPassword: sealed };
  server = await startFeature({
    manifest,
    migrations,
    coreServices: true,
    load: () => import("../../../features/ldap/index.js"),
    pluginWasOff,
    before: (sqlite) => {
      vi.mocked(getDb).mockReturnValue(drizzle(sqlite) as never);
      for (const { id, sql } of migrations.sqlite) {
        sqlite.exec(sql);
        sqlite
          .prepare("INSERT INTO plugin_migrations VALUES ('ldap', ?, ?)")
          .run(id, checksum(sql));
      }
      const insert = sqlite.prepare(
        "INSERT INTO p_ldap_providers (id, name, enabled, config) VALUES (?, ?, ?, ?)",
      );
      insert.run(4, "Corp LDAP", 1, JSON.stringify(config));
      insert.run(5, "Old LDAP", 0, "{}");
    },
  });
  return server;
}

async function signIn() {
  const method = getLoginMethod("ldap")!;
  const identity = await method.verify!(
    {
      body: { username: "bob", password: "hunter2" },
      query: {},
      headers: {},
      ip: "10.0.0.1",
    } as never,
    "4",
  );
  return findOrProvisionExternalUser(identity as never, "desktop");
}

describe("a 26.12 server with the LDAP plugin", () => {
  it("signs a linked person in to the same account", async () => {
    h.state.users.set("u-other", {
      id: "u-other",
      username: "admin",
      passwordHash: "x",
      isAdmin: true,
    });
    h.state.users.set("u-bob", {
      id: "u-bob",
      username: "bob",
      passwordHash: "",
      isAdmin: false,
    });
    h.state.identities.push({
      id: 1,
      userId: "u-bob",
      providerId: "ldap:4",
      subject: "bob",
      email: "bob@example.com",
    });
    const { applied } = await upgrade();
    expect(applied).toEqual([]);
    const user = await signIn();
    expect(user).toMatchObject({ id: "u-bob", isAdmin: true });
    expect(h.state.users.size).toBe(2);
    expect(h.state.identities).toHaveLength(1);
  });

  it("does not make an account for someone new unless that is on", async () => {
    h.state.users.set("u-other", {
      id: "u-other",
      username: "admin",
      passwordHash: "x",
      isAdmin: true,
    });
    await upgrade();
    await expect(signIn()).rejects.toMatchObject({
      status: 403,
      code: "registration_disabled",
    });
  });

  it("lists its directories as they were", async () => {
    await upgrade();
    expect(await getLoginMethod("ldap")!.describe!()).toMatchObject([
      { id: "4", label: "Corp LDAP", enabled: true },
      { id: "5", label: "Old LDAP", enabled: false },
    ]);
  });

  it("keeps directories off when the plugin was off", async () => {
    const { ctx } = await upgrade(true);
    expect(await getLoginMethod("ldap")!.describe!()).toMatchObject([
      { id: "4", enabled: false },
      { id: "5", enabled: false },
    ]);
    expect(await ctx.pluginWasOff.get()).toBe(false);
    await expect(signIn()).rejects.toMatchObject({ status: 404 });
  });
});

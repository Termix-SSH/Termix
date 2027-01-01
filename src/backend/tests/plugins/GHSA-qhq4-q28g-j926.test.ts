/**
 * GHSA-qhq4-q28g-j926. Naming a user through a service or a shared secret is
 * the same switch as ctx.asUser, so it needs the grant and a usable account.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const grants = new Map<string, string[]>();
const disabledUsers = new Set<string>();

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    findById: async (id: string) =>
      id === "gone"
        ? null
        : {
            id,
            disabledAt: disabledUsers.has(id)
              ? "2026-11-16T00:00:00.000Z"
              : null,
          },
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async (pluginId: string) =>
      (grants.get(pluginId) ?? []).map((capability) => ({
        pluginId,
        capability,
      })),
  }),
}));

vi.mock("../../audit/audit-logger.js", () => ({ logAudit: async () => {} }));

vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ hasPermission: async () => true }),
  },
}));

const { createPluginContext, createPluginHandle } =
  await import("../../plugins/ctx.js");
const { invalidatePluginPermissionCache } =
  await import("../../plugins/permissions.js");
const { runAsActor } = await import("../../plugins/actor.js");
const { provideService } = await import("../../plugins/service-registry.js");
const { offerSecret } = await import("../../plugins/secret-registry.js");

provideService({
  service: "other.read",
  pluginId: "other",
  permission: "other.use",
  implementation: { read: async () => "data" },
});
offerSecret({
  pluginId: "other",
  pluginName: "Other",
  key: "token",
  permission: "other.use",
  resolve: async (userId) => `token of ${userId}`,
});

function context() {
  const manifest = {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.0.0",
    description: "",
    author: { name: "Termix Tests" },
    license: "MIT",
    category: "Productivity",
    engine: { termix: ">=2.9.0", api: "1" },
    capabilities: ["users:impersonate"],
    requires: [{ service: "other.read" }],
    requiresSecret: [{ plugin: "other", key: "token" }],
  } as never;
  return createPluginContext(
    manifest,
    createPluginHandle("sample-plugin", { activate: () => {} }),
  );
}

type Reader = {
  read: () => Promise<string>;
  asUser: (userId: string) => Reader;
};

const asOwner = <T>(work: () => Promise<T>) =>
  runAsActor("owner", "request", work);

/** Every way of naming a user that is not ctx.asUser. */
function ways(userId: string) {
  const ctx = context();
  return [
    () => ctx.services.get<Reader>("other.read", { userId }).read(),
    () => ctx.services.get<Reader>("other.read").asUser(userId).read(),
    () => ctx.secrets.getShared("other", "token", { userId }),
  ];
}

beforeEach(() => {
  grants.clear();
  disabledUsers.clear();
  invalidatePluginPermissionCache();
});

describe("GHSA-qhq4-q28g-j926", () => {
  it("refuses another user while impersonation is only declared", async () => {
    for (const way of ways("victim")) {
      await expect(asOwner(way)).rejects.toThrow(/users:impersonate/);
    }
  });

  it("refuses an account that is turned off or gone", async () => {
    grants.set("sample-plugin", ["users:impersonate"]);
    disabledUsers.add("victim");
    for (const way of [...ways("victim"), ...ways("gone")]) {
      await expect(asOwner(way)).rejects.toThrow(/turned off or gone/);
    }
  });

  it("allows it once granted, and needs no grant for the actor", async () => {
    for (const way of ways("owner")) {
      await expect(asOwner(way)).resolves.toBeDefined();
    }
    grants.set("sample-plugin", ["users:impersonate"]);
    invalidatePluginPermissionCache();
    for (const way of ways("victim")) {
      await expect(asOwner(way)).resolves.toBeDefined();
    }
  });
});

/**
 * ctx.asUser needs users:impersonate granted, not only declared. It is a held
 * capability, so a plugin waiting out the admin hold, or one an admin refused,
 * must not run anything as another user.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const grants = new Map<string, string[]>();
const auditEntries: Array<Record<string, unknown>> = [];
const disabledUsers = new Set<string>();

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    findById: async (id: string) => ({
      id,
      disabledAt: disabledUsers.has(id) ? "2026-11-16T00:00:00.000Z" : null,
    }),
  }),
  createCurrentPluginPermissionGrantRepository: () => ({
    listByPlugin: async (pluginId: string) =>
      (grants.get(pluginId) ?? []).map((capability) => ({
        pluginId,
        capability,
      })),
  }),
}));

vi.mock("../../utils/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    auditEntries.push(entry);
  },
}));

const { createPluginContext, createPluginHandle } =
  await import("../../plugins/ctx.js");
const { invalidatePluginPermissionCache } =
  await import("../../plugins/permissions.js");
const { runAsActor } = await import("../../plugins/actor.js");
function manifest(capabilities: string[]) {
  return {
    id: "sample-plugin",
    name: "Sample Plugin",
    version: "1.0.0",
    description: "",
    author: { name: "Termix Tests" },
    license: "MIT",
    category: "Productivity",
    engine: { termix: ">=2.9.0", api: "1" },
    capabilities,
  } as never;
}

function context(declared: string[]) {
  const value = manifest(declared);
  const handle = createPluginHandle("sample-plugin", {
    activate: () => {},
  });
  return createPluginContext(value, handle);
}

beforeEach(() => {
  grants.clear();
  auditEntries.length = 0;
  invalidatePluginPermissionCache();
});

describe("GHSA-p8p7-x6j6-m26p", () => {
  it("refuses to switch user while impersonation is only declared", async () => {
    const ctx = context(["users:impersonate"]);
    const ran = vi.fn();
    await runAsActor("owner", "request", async () => {
      await expect(ctx.asUser("victim", ran)).rejects.toThrow(
        /users:impersonate/,
      );
    });
    expect(ran).not.toHaveBeenCalled();
  });

  it("switches once an admin granted it", async () => {
    grants.set("sample-plugin", ["users:impersonate"]);
    const ctx = context(["users:impersonate"]);
    const ran = vi.fn();
    await runAsActor("owner", "request", () => ctx.asUser("victim", ran));
    expect(ran).toHaveBeenCalledOnce();
  });
});

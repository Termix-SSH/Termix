import { describe, expect, it, vi } from "vitest";

const resolveHost = vi.fn(async (_hostId: number) => ({
  id: 9,
  userId: "owner",
  syncId: "host-9",
  name: "web",
  ip: "10.0.0.9",
  port: 22,
  username: "root",
  authType: "none",
  password: null,
  key: null,
  jumpHosts: [],
  loginRequired: true,
}));
const hostResolverFor = vi.fn(async () => resolveHost);

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentRoleRepository: () => ({ listUserRoleIds: async () => [3] }),
  createCurrentUserRepository: () => ({
    findById: async () => ({ username: "owner" }),
  }),
  createCurrentRbacAccessRepository: () => ({
    listVisibleHostAccessEntries: async () => [
      { hostId: 9, permissionLevel: "view", expiresAt: null },
      { hostId: 9, permissionLevel: "edit", expiresAt: null },
      { hostId: 9, permissionLevel: "connect", expiresAt: null },
    ],
  }),
  createCurrentHostResolutionRepository: () => ({
    listOwnedHostIds: async () => new Set<number>(),
  }),
}));
vi.mock("../../hosts/host-resolver.js", () => ({ hostResolverFor }));
vi.mock("../../sync/host-plugin-settings.js", () => ({
  exportHostPluginSettings: async () => new Map(),
  importHostPluginSettings: async () => {},
}));
vi.mock("../../sync/host-protocol-auth.js", () => ({
  exportProtocolLogins: async () => ({}),
  importProtocolLogins: async () => {},
  listStoredProtocols: async () => new Map(),
  exportSharedProtocolLogins: async () => ({}),
}));

const { registerCoreSyncEntities } = await import("../../sync/entities.js");
const { getEntity } = await import("../../plugins/sync-registry.js");
registerCoreSyncEntities();

describe("shared host with no login for the recipient", () => {
  it("still syncs with its strongest level, marked as needing a login", async () => {
    const entity = getEntity("sharedHosts") as unknown as {
      load: (userId: string) => Promise<Array<Record<string, unknown>>>;
    };
    const rows = await entity.load("user-1");

    expect(resolveHost).toHaveBeenCalledWith(9);
    expect(hostResolverFor).toHaveBeenCalledWith("user-1", [9], {
      allowMissingLogin: true,
      withoutPluginSettings: true,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].syncId).toBe("host-9");
    expect(rows[0].loginRequired).toBeUndefined();
    expect(rows[0].shared).toMatchObject({
      secretWithheld: true,
      loginRequired: true,
      permissionLevel: "edit",
    });
  });
});

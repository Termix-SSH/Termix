import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ level: "connect" }));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentRoleRepository: () => ({ listUserRoleIds: async () => [] }),
  createCurrentUserRepository: () => ({
    findById: async () => ({ username: "owner" }),
  }),
  createCurrentRbacAccessRepository: () => ({
    listVisibleHostAccessEntries: async () => [
      { hostId: 9, permissionLevel: state.level, expiresAt: null },
    ],
  }),
  createCurrentHostResolutionRepository: () => ({
    listOwnedHostIds: async () => new Set<number>(),
  }),
}));
vi.mock("../../hosts/host-resolver.js", () => ({
  hostResolverFor: async () => async () => ({
    id: 9,
    userId: "owner",
    syncId: "host-9",
    name: "web",
    ip: "10.0.0.9",
    port: 22,
    username: "root",
    authType: "password",
    connectionType: "ssh",
    hostKeyFingerprint: "abc",
    notes: "private note",
    customFields: [{ name: "Rack", value: "private rack" }],
    socks5Host: "private-proxy",
    portKnockSequence: "private-7000",
    sshOptions: {
      agentSocketPath: "/run/private-agent",
      environmentVariables: [{ key: "A", value: "seen by view" }],
    },
    jumpHosts: [],
  }),
}));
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

async function sent() {
  const [row] = await getEntity("sharedHosts")!.load!("user-1");
  return row;
}

beforeEach(() => (state.level = "connect"));

describe("GHSA-63p3-8mx6-xgxq a shared host in the sync feed", () => {
  it("has what a connect share needs and nothing more", async () => {
    const row = await sent();
    expect(row).toMatchObject({
      name: "web",
      ip: "10.0.0.9",
      port: 22,
      username: "root",
      hostKeyFingerprint: "abc",
    });
    expect(JSON.stringify(row)).not.toContain("private");
  });

  it("clears what an older copy still holds", async () => {
    expect(await sent()).toMatchObject({
      notes: null,
      customFields: null,
      socks5Host: null,
      portKnockSequence: null,
      sshOptions: null,
    });
  });

  it("keeps the configuration for a view share, without the owner's agent", async () => {
    state.level = "view";
    const row = await sent();
    expect(row.notes).toBe("private note");
    expect(row.sshOptions).toContain("seen by view");
    expect(row.sshOptions).not.toContain("private-agent");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

interface Grant {
  id: number;
  userId: string | null;
  grantedBy: string;
  permissionLevel: string;
  roleId: number | null;
  expiresAt: string | null;
}

const state = vi.hoisted(() => ({
  hostGrants: [] as Grant[],
  credentialGrants: [] as Grant[],
  roles: {} as Record<string, number[]>,
}));

const canManage = (grants: Grant[], userId: string) =>
  userId === "owner" ||
  grants.some((g) => g.userId === userId && g.permissionLevel === "manage");

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware: () => vi.fn(),
      createDataAccessMiddleware: () => vi.fn(),
    }),
  },
}));

vi.mock("../../rbac/permission-manager.js", () => ({
  SHARE_PERMISSION_LEVELS: ["connect", "view", "edit", "manage"],
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: async (userId: string) => ({
        hasAccess: canManage(state.hostGrants, userId),
        isOwner: userId === "owner",
      }),
      hasAdminBypass: async () => false,
      requirePermission: () => vi.fn(),
      requireAdmin: () => vi.fn(),
      invalidateUserPermissionCache: vi.fn(),
    }),
  },
}));

vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostResolutionRepository: () => ({
    findHostOwnerId: async () => "owner",
  }),
  createCurrentRbacAccessRepository: () => ({
    listHostAccess: async () => [...state.hostGrants],
    revokeHostAccess: async (id: number) => {
      state.hostGrants = state.hostGrants.filter((g) => g.id !== id);
    },
    listHostIdsGrantedBy: async (userId: string) =>
      state.hostGrants.some((g) => g.grantedBy === userId) ? [1] : [],
  }),
  createCurrentCredentialRepository: () => ({
    findById: async () => ({ id: 5, userId: "owner" }),
  }),
  createCurrentRoleRepository: () => ({
    listUserRoleIds: async (id: string) => state.roles[id] ?? [],
  }),
  createCurrentCredentialAccessRepository: () => ({
    listForCredential: async () => [...state.credentialGrants],
    findActiveGrant: async (_id: number, userId: string) =>
      state.credentialGrants.find((g) => g.userId === userId) ?? null,
    revoke: async (id: number) => {
      state.credentialGrants = state.credentialGrants.filter(
        (g) => g.id !== id,
      );
    },
    listCredentialIdsGrantedBy: async () => [],
  }),
}));

const {
  pruneHostGrants,
  pruneCredentialGrants,
  grantsForFolderRule,
  clampToGrantorExpiry,
} = await import("../../rbac/share-access.js");

const grant = (
  id: number,
  userId: string | null,
  grantedBy: string,
  permissionLevel: string,
  more: Partial<Grant> = {},
): Grant => ({
  id,
  userId,
  grantedBy,
  permissionLevel,
  roleId: null,
  expiresAt: null,
  ...more,
});

const chain = (): Grant[] => [
  grant(2, "bob", "alice", "manage"),
  grant(3, "carol", "bob", "view"),
  grant(4, "dave", "owner", "view"),
];

describe("share pruning", () => {
  beforeEach(() => {
    state.hostGrants = chain();
    state.credentialGrants = chain();
    state.roles = {};
  });

  it("drops host shares passed on by someone who lost manage", async () => {
    expect(await pruneHostGrants(1)).toBe(2);
    expect(state.hostGrants.map((g) => g.userId)).toEqual(["dave"]);
  });

  it("keeps shares while the granter can still manage", async () => {
    state.hostGrants.push(grant(1, "alice", "owner", "manage"));
    expect(await pruneHostGrants(1)).toBe(0);
    expect(state.hostGrants).toHaveLength(4);
  });

  it("counts manage that comes from a role, until it ends", async () => {
    const viaRole = (expiresAt: string | null) => [
      grant(1, "carol", "bob", "view"),
      grant(2, null, "owner", "manage", { roleId: 7, expiresAt }),
    ];
    state.roles = { bob: [7] };
    state.hostGrants = viaRole(null);
    expect(await pruneHostGrants(1)).toBe(0);
    state.hostGrants = viaRole("2020-01-01T00:00:00.000Z");
    expect(await pruneHostGrants(1)).toBe(1);
    expect(state.hostGrants.map((g) => g.id)).toEqual([2]);
  });

  it("drops credential shares the same way", async () => {
    expect(await pruneCredentialGrants(5)).toBe(2);
    expect(state.credentialGrants.map((g) => g.userId)).toEqual(["dave"]);
  });
});

describe("grantsForFolderRule", () => {
  const entries = [
    { id: 1, userId: "bob", roleId: null },
    { id: 2, userId: null, roleId: 7 },
    { id: 3, userId: "carol", roleId: null },
  ];

  it("picks the grants of the rule's user or role", () => {
    expect(
      grantsForFolderRule(entries, { userId: "bob", roleId: null }).map(
        (e) => e.id,
      ),
    ).toEqual([1]);
    expect(
      grantsForFolderRule(entries, { userId: null, roleId: 7 }).map(
        (e) => e.id,
      ),
    ).toEqual([2]);
    expect(
      grantsForFolderRule(entries, { userId: null, roleId: null }),
    ).toEqual([]);
  });
});

describe("clampToGrantorExpiry", () => {
  const soon = "2030-01-01T00:00:00.000Z";
  const later = "2031-01-01T00:00:00.000Z";

  it("keeps any expiry when the grantor has none", () => {
    expect(clampToGrantorExpiry(null, null)).toBeNull();
    expect(clampToGrantorExpiry(later, null)).toBe(later);
  });

  it("never outlives the grantor's own grant", () => {
    expect(clampToGrantorExpiry(null, soon)).toBe(soon);
    expect(clampToGrantorExpiry(later, soon)).toBe(soon);
    expect(clampToGrantorExpiry(soon, later)).toBe(soon);
  });
});

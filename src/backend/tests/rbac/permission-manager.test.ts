import { describe, it, expect, vi, beforeEach } from "vitest";

// permission-manager imports the side-effectful DB barrel and the logger at the
// top level. Stub both so importing the module does not spin up the real
// database / encryption stack. We then drive hasPermission via a spied
// getUserPermissions so we test the wildcard-matching logic in isolation.
vi.mock("../../database/db/connection.js", () => ({ db: {} }));
vi.mock("../../logging/logger.js", () => ({
  databaseLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

const accessState = vi.hoisted(() => ({
  ownerId: "owner" as string,
  grant: null as {
    id: number;
    permissionLevel: string;
    expiresAt: string | null;
    lastAccessedAt?: string | null;
  } | null,
  touched: [] as number[],
  adminIds: new Set<string>(),
  rolePermissionCalls: 0,
  rolePermissions: [] as { permissions: string }[],
  ownedHostIds: new Set<number>(),
  visibleGrants: [] as {
    hostId: number;
    permissionLevel?: string;
    expiresAt?: string | null;
  }[],
  allUsers: [] as { id: string; isAdmin: boolean; disabledAt: string | null }[],
  allRoles: [] as { userId: string; roleName: string; permissions: string }[],
  ownedQueryCalls: 0,
  bypassSetting: null as string | null,
}));

vi.mock("../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: () => accessState.bypassSetting,
  createCurrentAccessReviewRepository: () => ({
    deleteExpired: async () => 0,
  }),
  createCurrentHostResolutionRepository: () => ({
    isHostOwnedByUser: async (_hostId: number, userId: string) =>
      userId === accessState.ownerId,
    findHostOwnerId: async () => accessState.ownerId,
    listOwnedHostIds: async () => {
      accessState.ownedQueryCalls += 1;
      if (!accessState.ownedHostIds) throw new Error("database is away");
      return accessState.ownedHostIds;
    },
  }),
  createCurrentRbacAccessRepository: () => ({
    listVisibleHostAccessEntries: async () =>
      accessState.visibleGrants.map((grant) => ({
        permissionLevel: "connect",
        expiresAt: null,
        ...grant,
      })),
    findActiveHostAccess: async () => accessState.grant,
    touchHostAccess: async (id: number) => {
      accessState.touched.push(id);
    },
    deleteExpiredHostAccess: async () => 0,
  }),
  createCurrentRoleRepository: () => ({
    listUserRoleIds: async () => [],
    listUserRolePermissions: async () => {
      accessState.rolePermissionCalls += 1;
      return accessState.rolePermissions;
    },
    listAllUserRolePermissions: async () => accessState.allRoles,
  }),
  createCurrentUserRepository: () => ({
    listAll: async () => accessState.allUsers,
    findById: async (userId: string) => ({
      id: userId,
      isAdmin: accessState.adminIds.has(userId),
      disabledAt: null,
    }),
  }),
}));

const { PermissionManager } = await import("../../rbac/permission-manager.js");

type PermissionManagerInstance = ReturnType<
  typeof PermissionManager.getInstance
>;

describe("PermissionManager.hasPermission wildcard matching", () => {
  let manager: PermissionManagerInstance;

  function withPermissions(permissions: string[]) {
    vi.spyOn(manager, "getUserPermissions").mockResolvedValue(permissions);
  }

  beforeEach(() => {
    manager = PermissionManager.getInstance();
    vi.restoreAllMocks();
  });

  it("grants everything for the global wildcard '*'", async () => {
    withPermissions(["*"]);
    expect(await manager.hasPermission("u1", "hosts.read")).toBe(true);
    expect(await manager.hasPermission("u1", "anything.at.all")).toBe(true);
  });

  it("grants an exact permission match", async () => {
    withPermissions(["hosts.read", "hosts.write"]);
    expect(await manager.hasPermission("u1", "hosts.read")).toBe(true);
  });

  it("grants via a prefix wildcard", async () => {
    withPermissions(["hosts.*"]);
    expect(await manager.hasPermission("u1", "hosts.read")).toBe(true);
    expect(await manager.hasPermission("u1", "hosts.write")).toBe(true);
  });

  it("grants via a deep prefix wildcard", async () => {
    withPermissions(["admin.users.*"]);
    expect(await manager.hasPermission("u1", "admin.users.delete")).toBe(true);
  });

  it("denies when no exact or wildcard permission matches", async () => {
    withPermissions(["hosts.read"]);
    expect(await manager.hasPermission("u1", "hosts.write")).toBe(false);
    expect(await manager.hasPermission("u1", "credentials.read")).toBe(false);
  });

  it("denies when the user has no permissions", async () => {
    withPermissions([]);
    expect(await manager.hasPermission("u1", "hosts.read")).toBe(false);
  });

  it("does not let a narrower wildcard grant a sibling branch", async () => {
    withPermissions(["hosts.read.*"]);
    expect(await manager.hasPermission("u1", "hosts.write")).toBe(false);
  });

  it("resolves wildcards for a runtime-registered permission group", async () => {
    const { registerPluginPermissions, resetPermissionCatalog } =
      await import("../../rbac/permission-catalog.js");

    registerPluginPermissions({
      group: "testplugin",
      pluginId: "testplugin",
      label: "Test Plugin",
      permissions: ["testplugin.view", "testplugin.manage"],
    });

    try {
      withPermissions(["testplugin.*"]);
      expect(await manager.hasPermission("u1", "testplugin.view")).toBe(true);
      expect(await manager.hasPermission("u1", "testplugin.manage")).toBe(true);

      withPermissions(["*"]);
      expect(await manager.hasPermission("u1", "testplugin.view")).toBe(true);
    } finally {
      resetPermissionCatalog();
    }
  });
});

describe("PermissionManager.canAccessHost level hierarchy", () => {
  const manager = PermissionManager.getInstance();
  const actions = ["connect", "view", "edit", "manage"] as const;
  const levels = ["connect", "view", "edit", "manage"] as const;
  const rank = { connect: 1, view: 2, edit: 3, manage: 4 } as const;

  beforeEach(() => {
    vi.restoreAllMocks();
    accessState.ownerId = "owner";
    accessState.grant = null;
    accessState.touched = [];
    accessState.adminIds = new Set();
  });

  it("grants the owner every action including delete", async () => {
    for (const action of [...actions, "delete"] as const) {
      const info = await manager.canAccessHost("owner", 42, action);
      expect(info).toMatchObject({ hasAccess: true, isOwner: true });
    }
  });

  it("denies everything without a grant", async () => {
    const info = await manager.canAccessHost("stranger", 42, "connect");
    expect(info).toMatchObject({ hasAccess: false, isShared: false });
  });

  it("enforces the connect < view < edit < manage hierarchy", async () => {
    for (const level of levels) {
      accessState.grant = { id: 5, permissionLevel: level, expiresAt: null };
      for (const action of actions) {
        const info = await manager.canAccessHost("recipient", 42, action);
        expect(info.hasAccess).toBe(rank[level] >= rank[action]);
        expect(info.permissionLevel).toBe(level);
        expect(info.isShared).toBe(true);
      }
    }
  });

  it("never grants delete to a shared recipient", async () => {
    accessState.grant = { id: 5, permissionLevel: "manage", expiresAt: null };
    const info = await manager.canAccessHost("recipient", 42, "delete");
    expect(info.hasAccess).toBe(false);
  });

  it("normalizes the legacy 'view' string mapping and unknown levels to connect", async () => {
    accessState.grant = { id: 5, permissionLevel: "bogus", expiresAt: null };
    const connect = await manager.canAccessHost("recipient", 42, "connect");
    expect(connect.hasAccess).toBe(true);
    expect(connect.permissionLevel).toBe("connect");

    const view = await manager.canAccessHost("recipient", 42, "view");
    expect(view.hasAccess).toBe(false);
  });

  it("only touches the grant timestamp on connect", async () => {
    accessState.grant = { id: 5, permissionLevel: "manage", expiresAt: null };
    await manager.canAccessHost("recipient", 42, "manage");
    expect(accessState.touched).toEqual([]);
    await manager.canAccessHost("recipient", 42, "connect");
    expect(accessState.touched).toEqual([5]);
  });

  it("notes the use of a grant at most once a minute", async () => {
    accessState.touched = [];
    const used = (msAgo: number) => ({
      id: 5,
      permissionLevel: "connect",
      expiresAt: null,
      lastAccessedAt: new Date(Date.now() - msAgo).toISOString(),
    });
    accessState.grant = used(10_000);
    await manager.canAccessHost("recipient", 42, "connect");
    expect(accessState.touched).toEqual([]);
    accessState.grant = used(61_000);
    await manager.canAccessHost("recipient", 42, "connect");
    expect(accessState.touched).toEqual([5]);
  });

  it("grants admins owner-equivalent access to any host via bypass", async () => {
    accessState.adminIds = new Set(["adminUser"]);
    for (const action of actions) {
      const info = await manager.canAccessHost("adminUser", 42, action);
      expect(info).toMatchObject({
        hasAccess: true,
        isOwner: false,
        isAdminBypass: true,
        permissionLevel: "manage",
      });
    }
  });

  it("upgrades an under-privileged admin's share access via bypass", async () => {
    accessState.adminIds = new Set(["adminUser"]);
    accessState.grant = { id: 7, permissionLevel: "connect", expiresAt: null };
    const info = await manager.canAccessHost("adminUser", 42, "manage");
    expect(info).toMatchObject({ hasAccess: true, isAdminBypass: true });
  });

  it("gives admins no bypass when admin host access is turned off", async () => {
    accessState.adminIds = new Set(["adminUser"]);
    accessState.bypassSetting = "false";
    try {
      const info = await manager.canAccessHost("adminUser", 42, "view");
      expect(info.hasAccess).toBe(false);
      expect(info.isAdminBypass).toBeUndefined();
    } finally {
      accessState.bypassSetting = null;
    }
  });

  it("says no and that it could not check when the database is away", async () => {
    vi.spyOn(
      await import("../../database/repositories/factory.js"),
      "createCurrentRoleRepository",
    ).mockImplementationOnce(() => {
      throw new Error("database is away");
    });
    const info = await manager.canAccessHost("stranger", 42);
    expect(info).toMatchObject({ hasAccess: false, checkFailed: true });
    const denied = await manager.canAccessHost("stranger", 42);
    expect(denied).toMatchObject({ hasAccess: false });
    expect(denied.checkFailed).toBeUndefined();
  });

  it("does not grant a non-admin stranger admin bypass", async () => {
    const info = await manager.canAccessHost("stranger", 42, "manage");
    expect(info.hasAccess).toBe(false);
    expect(info.isAdminBypass).toBeUndefined();
  });
});

describe("PermissionManager.getUserPermissions caching", () => {
  let manager: PermissionManagerInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    manager = PermissionManager.getInstance();
    accessState.rolePermissionCalls = 0;
    accessState.rolePermissions = [{ permissions: '["hosts.read"]' }];
    manager.invalidateUserPermissionCache("cache-user");
  });

  it("serves repeat lookups from cache instead of re-querying roles", async () => {
    expect(await manager.getUserPermissions("cache-user")).toEqual([
      "hosts.read",
    ]);
    expect(await manager.getUserPermissions("cache-user")).toEqual([
      "hosts.read",
    ]);

    expect(accessState.rolePermissionCalls).toBe(1);
  });

  it("re-reads roles after an explicit invalidation", async () => {
    await manager.getUserPermissions("cache-user");
    manager.invalidateUserPermissionCache("cache-user");
    accessState.rolePermissions = [{ permissions: '["hosts.write"]' }];

    expect(await manager.getUserPermissions("cache-user")).toEqual([
      "hosts.write",
    ]);
    expect(accessState.rolePermissionCalls).toBe(2);
  });

  it("expires an entry once its own TTL has passed", async () => {
    vi.useFakeTimers();
    try {
      await manager.getUserPermissions("cache-user");
      // Just past the 5 minute TTL.
      vi.advanceTimersByTime(5 * 60 * 1000 + 1);
      await manager.getUserPermissions("cache-user");

      expect(accessState.rolePermissionCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a still-fresh entry when the sweep runs", async () => {
    vi.useFakeTimers();
    try {
      await manager.getUserPermissions("cache-user");
      // Fire the periodic sweep without crossing this entry's own TTL. The
      // old implementation cleared the whole map here, expiring every active
      // user at once.
      vi.advanceTimersByTime(5 * 60 * 1000 - 1000);
      await manager.getUserPermissions("cache-user");

      expect(accessState.rolePermissionCalls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns an empty set rather than throwing when role lookup fails", async () => {
    manager.invalidateUserPermissionCache("boom-user");
    accessState.rolePermissions = [{ permissions: "not-json" }];

    expect(await manager.getUserPermissions("boom-user")).toEqual([]);
  });
});

describe("PermissionManager.hostAccessChecker", () => {
  const manager = PermissionManager.getInstance();
  const actions = ["connect", "view", "edit", "manage", "delete"] as const;

  beforeEach(() => {
    accessState.adminIds = new Set();
    accessState.ownedHostIds = new Set([1]);
    accessState.ownerId = "owner";
    accessState.visibleGrants = [];
    accessState.grant = null;
  });

  it.each(["connect", "view", "edit", "manage", "something-old"])(
    "answers like canAccessHost for a %s grant",
    async (permissionLevel) => {
      const grant = { permissionLevel, expiresAt: "2099-01-01T00:00:00.000Z" };
      accessState.grant = { id: 5, ...grant };
      accessState.visibleGrants = [{ hostId: 2, ...grant }];
      const can = await manager.hostAccessChecker("u1");
      for (const action of actions) {
        expect(can(2, action)).toEqual(
          await manager.canAccessHost("u1", 2, action),
        );
      }
    },
  );

  it("knows the owner, strangers and admins", async () => {
    const can = await manager.hostAccessChecker("owner");
    expect(can(1, "delete")).toMatchObject({ hasAccess: true, isOwner: true });
    expect(can(2)).toMatchObject({ hasAccess: false, isShared: false });

    accessState.adminIds = new Set(["admin1"]);
    accessState.visibleGrants = [{ hostId: 2 }];
    const admin = await manager.hostAccessChecker("admin1");
    expect(admin(2, "connect")).toMatchObject({ isShared: true });
    expect(admin(2, "manage")).toMatchObject({ isAdminBypass: true });
    expect(admin(3, "delete")).toMatchObject({ isAdminBypass: true });
  });

  it("uses the higher of a user's own grant and a role grant", async () => {
    accessState.visibleGrants = [
      { hostId: 2, permissionLevel: "connect" },
      { hostId: 2, permissionLevel: "manage" },
      { hostId: 2, permissionLevel: "view" },
    ];
    const can = await manager.hostAccessChecker("u1");
    expect(can(2, "manage").hasAccess).toBe(true);
  });
});

describe("PermissionManager.hostsWithoutAccess", () => {
  const manager = PermissionManager.getInstance();

  it("names the hosts someone lost, and none while the database is away", async () => {
    accessState.adminIds = new Set();
    accessState.ownedHostIds = new Set([1]);
    accessState.visibleGrants = [{ hostId: 2 }];
    expect(await manager.hostsWithoutAccess("u1", [1, 2, 3])).toEqual([3]);

    accessState.ownedHostIds = null as never;
    await expect(manager.hostsWithoutAccess("u1", [1])).rejects.toThrow(
      "database is away",
    );
    accessState.ownedHostIds = new Set();
  });
});

describe("PermissionManager.usersWithPermission", () => {
  it("matches what hasPermission would say for each account", async () => {
    const role = (userId: string, permission: string, roleName = "ops") => ({
      userId,
      roleName,
      permissions: JSON.stringify([permission]),
    });
    accessState.allUsers = [
      { id: "admin", isAdmin: true, disabledAt: null },
      { id: "exact", isAdmin: false, disabledAt: null },
      { id: "wild", isAdmin: false, disabledAt: null },
      { id: "other", isAdmin: false, disabledAt: null },
      { id: "fake-admin", isAdmin: false, disabledAt: null },
      { id: "off", isAdmin: true, disabledAt: "2026-01-01" },
    ];
    accessState.allRoles = [
      role("exact", "sharing.use"),
      role("wild", "sharing.*"),
      role("other", "docker.use"),
      role("fake-admin", "*", "admin"),
      role("off", "*"),
    ];
    expect([
      ...(await PermissionManager.getInstance().usersWithPermission(
        "sharing.use",
      )),
    ]).toEqual(["admin", "exact", "wild"]);
  });
});

describe("PermissionManager.filterAccessibleHostIds", () => {
  let manager: PermissionManagerInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    manager = PermissionManager.getInstance();
    accessState.adminIds = new Set();
    accessState.ownedHostIds = new Set();
    accessState.visibleGrants = [];
    accessState.ownedQueryCalls = 0;
  });

  it("keeps hosts the user owns", async () => {
    accessState.ownedHostIds = new Set([1, 2]);

    const allowed = await manager.filterAccessibleHostIds("u1", [1, 2, 3]);

    expect([...allowed].sort()).toEqual([1, 2]);
  });

  it("keeps hosts shared with the user", async () => {
    accessState.visibleGrants = [{ hostId: 7 }];

    const allowed = await manager.filterAccessibleHostIds("u1", [7, 8]);

    expect([...allowed]).toEqual([7]);
  });

  it("combines owned and shared without duplicating", async () => {
    accessState.ownedHostIds = new Set([1]);
    accessState.visibleGrants = [{ hostId: 1 }, { hostId: 2 }];

    const allowed = await manager.filterAccessibleHostIds("u1", [1, 2, 3]);

    expect([...allowed].sort()).toEqual([1, 2]);
  });

  it("excludes another tenant's hosts", async () => {
    accessState.ownedHostIds = new Set([1]);

    const allowed = await manager.filterAccessibleHostIds("u1", [1, 99, 100]);

    expect(allowed.has(99)).toBe(false);
    expect(allowed.has(100)).toBe(false);
  });

  it("gives an admin every host without per-host lookups", async () => {
    accessState.adminIds = new Set(["admin1"]);

    const allowed = await manager.filterAccessibleHostIds(
      "admin1",
      [1, 2, 3, 4],
    );

    expect([...allowed].sort()).toEqual([1, 2, 3, 4]);
  });

  it("filters an admin's list like anyone else's when admin host access is off", async () => {
    accessState.adminIds = new Set(["admin1"]);
    accessState.ownedHostIds = new Set([2]);
    accessState.bypassSetting = "false";
    try {
      const allowed = await manager.filterAccessibleHostIds("admin1", [1, 2]);
      expect([...allowed]).toEqual([2]);
    } finally {
      accessState.bypassSetting = null;
    }
  });

  it("resolves the whole fleet with a single owned-hosts query", async () => {
    accessState.ownedHostIds = new Set(
      Array.from({ length: 500 }, (_, i) => i + 1),
    );
    const ids = Array.from({ length: 500 }, (_, i) => i + 1);

    const allowed = await manager.filterAccessibleHostIds("u1", ids);

    expect(allowed.size).toBe(500);
    // The point of the batch path: cost does not scale with host count.
    expect(accessState.ownedQueryCalls).toBe(1);
  });

  it("short-circuits an empty list without querying", async () => {
    const allowed = await manager.filterAccessibleHostIds("u1", []);

    expect(allowed.size).toBe(0);
    expect(accessState.ownedQueryCalls).toBe(0);
  });

  it("fails closed when the lookup throws", async () => {
    accessState.ownedHostIds = null as unknown as Set<number>;

    const allowed = await manager.filterAccessibleHostIds("u1", [1, 2]);

    expect(allowed.size).toBe(0);
  });
});

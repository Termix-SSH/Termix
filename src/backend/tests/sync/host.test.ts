import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listChanges: vi.fn(),
  findHostIdBySyncId: vi.fn(),
  listHostIdsBySyncIds: vi.fn(),
  reachable: new Set<number>(),
  canAccessHost: vi.fn(),
  findById: vi.fn(),
  getLink: vi.fn(),
  generateJWTToken: vi.fn(),
  revokeSession: vi.fn(),
  getEntity: vi.fn(),
  findStoredIds: vi.fn(),
}));

vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware: () => vi.fn(),
      generateJWTToken: mocks.generateJWTToken,
      revokeSession: mocks.revokeSession,
    }),
  },
}));
vi.mock("../../logging/logger.js", () => ({
  syncLogger: { error: vi.fn(), warn: vi.fn() },
}));
vi.mock("../../utils/app-version.js", () => ({
  getLocalVersion: () => "26.10.3",
}));
vi.mock("../../notify/core-notify.js", () => ({ sendCoreAlert: vi.fn() }));
vi.mock("../../plugins/loaded.js", () => ({ loadedPlugins: vi.fn() }));
vi.mock("../../plugins/sync-registry.js", () => ({
  getEntity: mocks.getEntity,
  listEntities: () => [{ type: "hosts", owner: "core", order: 10 }],
  onEntitiesChanged: vi.fn(),
}));
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentHostRepository: () => ({ findById: mocks.findById }),
  createCurrentHostResolutionRepository: () => ({
    findHostIdBySyncId: mocks.findHostIdBySyncId,
    listHostIdsBySyncIds: mocks.listHostIdsBySyncIds,
  }),
  createCurrentPluginPermissionGrantRepository: vi.fn(),
  createCurrentPluginRepository: vi.fn(),
  createCurrentRepositoryContext: vi.fn(),
  createCurrentSessionRepository: vi.fn(),
  createCurrentSettingsRepository: vi.fn(),
  createCurrentUserRepository: vi.fn(),
}));
vi.mock("../../preferences/branding-settings.js", () => ({
  resolveBrandingSettings: async () => ({ appName: "Termix" }),
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      canAccessHost: mocks.canAccessHost,
      hostAccessChecker: async () => (id: number) => ({
        hasAccess: mocks.reachable.has(id),
      }),
    }),
  },
}));
vi.mock("../../sync/entities.js", () => ({
  registerCoreSyncEntities: vi.fn(),
}));
vi.mock("../../sync/store.js", () => ({
  findStoredIds: mocks.findStoredIds,
}));
vi.mock("../../sync/wire.js", () => ({}));
vi.mock("../../sync/client/kept.js", () => ({
  noteKept: vi.fn(),
  relink: vi.fn(),
  restoreKept: vi.fn(),
}));
vi.mock("../../sync/records.js", () => ({
  listChanges: mocks.listChanges,
  restoredTo: vi.fn(),
  recordKey: (type: string, id: string) => `${type}\u0000${id}`,
}));
vi.mock("../../sync/server/write-listeners.js", () => ({
  onLocalWrite: vi.fn(),
}));
vi.mock("../../sync/accounts.js", () => ({
  createAccount: vi.fn(),
  listAccounts: vi.fn(),
  removeAccount: vi.fn(),
}));
vi.mock("../../sync/active-account.js", () => ({
  getActiveUserId: vi.fn(),
  setActiveUserId: vi.fn(),
}));
vi.mock("../../sync/server/feed.js", () => ({
  withUserLock: (_userId: string, fn: () => unknown) => fn(),
  reconcileUser: async () => ({ wire: new Map(), unread: ["hosts"] }),
  addListener: vi.fn(),
}));
vi.mock("../../sync/server/push.js", () => ({}));
vi.mock("../../sync/client/link-store.js", () => ({
  getLink: mocks.getLink,
  listLinks: vi.fn(),
  createLink: vi.fn(),
  updateLink: vi.fn(),
  deleteLink: vi.fn(),
}));
vi.mock("../../sync/client/http.js", () => ({
  normalizeServerUrl: vi.fn(),
  RemoteError: class RemoteError extends Error {},
  remoteFetch: vi.fn(),
  remoteJson: vi.fn(),
}));
vi.mock("../../sync/client/electron-proxy.js", () => ({
  applyElectronProxyConfig: vi.fn(),
}));
vi.mock("../../sync/client/plugins.js", () => ({
  lastRemotePlugins: () => [],
  mirrorPlugins: vi.fn(),
}));

vi.mock("../../plugins/registries.js", () => ({
  customRegistryKeys: async () => [],
}));

const { createSyncHost } = await import("../../sync/host.js");
const { loadedPlugins } = await import("../../plugins/loaded.js");
const repositories = await import("../../database/repositories/factory.js");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listChanges.mockResolvedValue([]);
});

describe("host.feed.changes", () => {
  it("answers an empty page with the entity types past the newest change", async () => {
    const cursor = Number.MAX_SAFE_INTEGER;
    const page = await createSyncHost().feed.changes("user-1", cursor, 1000);
    expect(page).toEqual({
      records: [],
      hasMore: false,
      nextCursor: cursor,
      entityTypes: [
        { type: "hosts", owner: "core", order: 10, readOnly: false },
      ],
      unread: ["hosts"],
    });
  });

  it("asks for one more row than the limit to know if more remain", async () => {
    await createSyncHost().feed.changes("user-1", 0, 1000);
    expect(mocks.listChanges).toHaveBeenCalledWith(
      "user-1",
      0,
      1001,
      undefined,
    );
  });

  it("leaves out records of types this server does not run", async () => {
    mocks.listChanges.mockResolvedValue([
      { seq: 5, entityType: "gone", syncId: "a", revision: 1, deleted: false },
    ]);
    const page = await createSyncHost().feed.changes("user-1", 0, 10);
    expect(page.records).toEqual([]);
    expect(page.nextCursor).toBe(5);
  });
});

describe("host.hosts.findForSync", () => {
  beforeEach(() => {
    mocks.findHostIdBySyncId.mockResolvedValue(41);
    mocks.canAccessHost.mockImplementation(async (_user, _host, action) => ({
      hasAccess: action === "connect",
    }));
    mocks.findById.mockResolvedValue({ name: "Shared host", ip: "10.0.0.1" });
  });

  it("resolves the server ID for a connect only recipient", async () => {
    const found = await createSyncHost().hosts.findForSync(
      "recipient",
      "host-sync-id",
    );
    expect(mocks.canAccessHost).toHaveBeenCalledWith(
      "recipient",
      41,
      "connect",
    );
    expect(found).toEqual({ id: 41, name: "Shared host" });
  });

  it("does not disclose a host the caller cannot connect to", async () => {
    mocks.canAccessHost.mockResolvedValue({ hasAccess: false });
    expect(await createSyncHost().hosts.findForSync("u", "s")).toBeNull();
  });

  it("returns null for a missing sync ID", async () => {
    mocks.findHostIdBySyncId.mockResolvedValue(null);
    expect(await createSyncHost().hosts.findForSync("u", "s")).toBeNull();
    expect(mocks.canAccessHost).not.toHaveBeenCalled();
  });
});

describe("host.sessions", () => {
  it("issues a long desktop session that shows in the sessions list", async () => {
    mocks.generateJWTToken.mockResolvedValue("token");
    const token = await createSyncHost().sessions.issueDesktop("u1", {
      days: 365,
      deviceInfo: "Laptop (sync)",
    });
    expect(token).toBe("token");
    expect(mocks.generateJWTToken).toHaveBeenCalledWith("u1", {
      expiresIn: "365d",
      deviceType: "desktop",
      deviceInfo: "Laptop (sync)",
    });
  });

  it("answers 404 outside the desktop app", () => {
    const previous = process.env.ELECTRON_EMBEDDED;
    delete process.env.ELECTRON_EMBEDDED;
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const next = vi.fn();
    (
      createSyncHost().sessions.desktopOnly() as (
        req: unknown,
        res: unknown,
        next: () => void,
      ) => void
    )({}, res, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(next).not.toHaveBeenCalled();
    if (previous !== undefined) process.env.ELECTRON_EMBEDDED = previous;
  });
});

describe("host.links", () => {
  it("reads the linked server registry", async () => {
    mocks.getLink.mockResolvedValue({ id: 1, serverUrl: "https://a.example" });
    expect(await createSyncHost().links.get()).toEqual({
      id: 1,
      serverUrl: "https://a.example",
    });
  });
});

describe("host.entities.idsOf", () => {
  it("maps sync ids to the user's own row ids", async () => {
    const entity = { type: "snippets", table: {} };
    mocks.getEntity.mockReturnValue(entity);
    mocks.findStoredIds.mockResolvedValue({ a: 3 });
    expect(
      await createSyncHost().entities.idsOf!("snippets", "u", ["a", "b"]),
    ).toEqual({ a: 3 });
    expect(mocks.findStoredIds).toHaveBeenCalledWith(entity, "u", ["a", "b"]);
  });

  it("maps hosts the user can reach, shared ones too, and no others", async () => {
    mocks.listHostIdsBySyncIds.mockResolvedValue(
      new Map([
        ["mine", 1],
        ["shared", 2],
        ["private", 3],
      ]),
    );
    mocks.reachable = new Set([1, 2]);
    expect(
      await createSyncHost().entities.idsOf!("hosts", "u", [
        "mine",
        "shared",
        "private",
        "gone",
      ]),
    ).toEqual({ mine: 1, shared: 2 });
  });

  it("answers nothing for an unknown or built type", async () => {
    mocks.getEntity.mockReturnValue(undefined);
    expect(await createSyncHost().entities.idsOf!("x", "u", ["a"])).toEqual({});
    mocks.getEntity.mockReturnValue({ type: "y", load: vi.fn() });
    expect(await createSyncHost().entities.idsOf!("y", "u", ["a"])).toEqual({});
  });
});

describe("host.plugins.listForDesktop", () => {
  it("calls what old desktops ship with bundled, and the rest builtin", async () => {
    const feature = (id: string) => ({
      id,
      source: "builtin",
      state: "active",
      manifest: { id, name: id, version: "1.0.0", capabilities: [] },
    });
    vi.mocked(loadedPlugins).mockReturnValue({
      list: () => [feature("docker"), feature("proxmox")],
    } as never);
    vi.mocked(repositories.createCurrentPluginRepository).mockReturnValue({
      listAll: async () => [],
    } as never);
    vi.mocked(
      repositories.createCurrentPluginPermissionGrantRepository,
    ).mockReturnValue({ listAll: async () => [] } as never);

    const { plugins } = (await createSyncHost().plugins.listForDesktop()) as {
      plugins: { id: string; source: string }[];
    };

    expect(plugins.map((plugin) => [plugin.id, plugin.source])).toEqual([
      ["docker", "bundled"],
      ["proxmox", "builtin"],
    ]);
  });
});

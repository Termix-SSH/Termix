import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, RequestHandler, Response } from "express";

const state = vi.hoisted(() => ({
  currentUserId: "admin1",
  users: new Map<
    string,
    {
      id: string;
      username: string;
      isAdmin: boolean;
      isOidc: boolean;
      passwordHash: string | null;
    }
  >(),
  unlockedUsers: new Set<string>(),
  updates: [] as { id: string; changes: Record<string, unknown> }[],
  auditCalls: [] as Record<string, unknown>[],
  secondFactors: [] as { userId: string; pluginId: string; factorId: string }[],
  trustedDevicesCleared: [] as string[],
  rolePermissions: new Map<string, string[]>(),
}));

vi.mock("../../../database/db/connection.js", () => ({ db: {} }));

vi.mock("../../../logging/logger.js", () => {
  const log = {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    debug: vi.fn(),
  };
  return { authLogger: log, databaseLogger: log };
});

vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async (params: Record<string, unknown>) => {
    state.auditCalls.push(params);
  },
  getRequestMeta: () => ({ ipAddress: "", userAgent: "" }),
}));

vi.mock("../../../crypto/data-crypto.js", () => ({
  DataCrypto: {
    canUserAccessData: (userId: string) => state.unlockedUsers.has(userId),
  },
}));

vi.mock("../../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      usersWithDEK: async (ids: string[]) =>
        new Set(ids.filter((id) => state.unlockedUsers.has(id))),
    }),
  },
}));

vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: { getInstance: () => ({}) },
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    listAll: async () => [...state.users.values()],
    listPage: async ({
      search,
      limit,
      offset,
    }: {
      search?: string;
      limit: number;
      offset: number;
    }) => {
      const term = search?.trim().toLowerCase();
      const matched = [...state.users.values()]
        .filter((u) => !term || u.username?.toLowerCase().includes(term))
        .sort((a, b) =>
          (a.username ?? "").localeCompare(b.username ?? "", undefined, {
            sensitivity: "base",
          }),
        );
      return {
        users: matched.slice(offset, offset + limit),
        total: matched.length,
      };
    },
    findById: async (id: string) => state.users.get(id) ?? null,
    findByUsername: async (username: string) =>
      [...state.users.values()].find((u) => u.username === username) ?? null,
    update: async (id: string, changes: Record<string, unknown>) => {
      state.updates.push({ id, changes });
      const user = state.users.get(id);
      if (user) Object.assign(user, changes);
    },
  }),
  createCurrentRoleRepository: () => ({
    switchUserRoleName: async () => {},
    assignRoleNameToUser: async () => {},
    listAllUserRolePermissions: async () =>
      [...state.rolePermissions].map(([userId, permissions]) => ({
        userId,
        roleName: "custom",
        permissions: JSON.stringify(permissions),
      })),
    listUserRolePermissions: async (userId: string) => [
      {
        roleName: "custom",
        permissions: JSON.stringify(state.rolePermissions.get(userId) ?? []),
      },
    ],
  }),
  createCurrentUserAuthRepository: () => ({
    listSecondFactors: async (userId: string) =>
      state.secondFactors.filter((row) => row.userId === userId),
    listUserIdsWithSecondFactors: async () =>
      new Set(state.secondFactors.map((row) => row.userId)),
    removeSecondFactor: async (
      userId: string,
      pluginId: string,
      factorId: string,
    ) => {
      state.secondFactors = state.secondFactors.filter(
        (row) =>
          !(
            row.userId === userId &&
            row.pluginId === pluginId &&
            row.factorId === factorId
          ),
      );
      return true;
    },
    clearSecondFactors: async (userId: string) => {
      const before = state.secondFactors.length;
      state.secondFactors = state.secondFactors.filter(
        (row) => row.userId !== userId,
      );
      return before - state.secondFactors.length;
    },
  }),
  createCurrentTrustedDeviceRepository: () => ({
    deleteByUserId: async (userId: string) => {
      state.trustedDevicesCleared.push(userId);
    },
  }),
  getCurrentSettingValue: () => null,
}));

const { registerUserAdminRoutes } =
  await import("../../../users/routes/user-admin-routes.js");
const { registerSecondFactor } = await import("../../../auth/registry.js");

// Capture the handlers registered on the router so we can invoke them directly
// without spinning up an HTTP server.
type Registered = { method: string; path: string; handler: RequestHandler };
const registered: Registered[] = [];

function fakeRouter() {
  const record =
    (method: string) =>
    (path: string, ...handlers: RequestHandler[]) => {
      registered.push({ method, path, handler: handlers[handlers.length - 1] });
    };
  return {
    get: record("get"),
    post: record("post"),
    put: record("put"),
    delete: record("delete"),
  } as unknown as import("express").Router;
}

registerUserAdminRoutes(fakeRouter(), (_req, _res, next) => next());

function findHandler(method: string, path: string): RequestHandler {
  const match = registered.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`No handler for ${method} ${path}`);
  return match.handler;
}

function makeReqRes(overrides: {
  body?: Record<string, unknown>;
  params?: Record<string, unknown>;
  query?: Record<string, unknown>;
}) {
  const req = {
    userId: state.currentUserId,
    body: overrides.body ?? {},
    params: overrides.params ?? {},
    query: overrides.query ?? {},
    headers: {},
  } as unknown as Request;

  const res = {
    statusCode: 200,
    jsonBody: null as unknown,
    headers: {} as Record<string, string>,
    status(code: number) {
      (this as unknown as { statusCode: number }).statusCode = code;
      return this;
    },
    json(payload: unknown) {
      (this as unknown as { jsonBody: unknown }).jsonBody = payload;
      return this;
    },
    setHeader(key: string, value: string) {
      (this as unknown as { headers: Record<string, string> }).headers[key] =
        value;
      return this;
    },
  } as unknown as Response & {
    statusCode: number;
    jsonBody: unknown;
    headers: Record<string, string>;
  };

  return { req, res };
}

async function invoke(
  method: string,
  path: string,
  overrides: {
    body?: Record<string, unknown>;
    params?: Record<string, unknown>;
    query?: Record<string, unknown>;
  } = {},
) {
  const handler = findHandler(method, path);
  const { req, res } = makeReqRes(overrides);
  await handler(req, res as unknown as Response, () => {});
  return res as unknown as {
    statusCode: number;
    jsonBody: Record<string, unknown> | null;
  };
}

beforeEach(() => {
  state.currentUserId = "admin1";
  state.secondFactors = [];
  state.trustedDevicesCleared = [];
  state.users = new Map([
    [
      "admin1",
      {
        id: "admin1",
        username: "admin",
        isAdmin: true,
        isOidc: false,
        passwordHash: "hash",
      },
    ],
    [
      "target1",
      {
        id: "target1",
        username: "target",
        isAdmin: false,
        isOidc: false,
        passwordHash: "hash",
      },
    ],
    [
      "locked1",
      {
        id: "locked1",
        username: "locked",
        isAdmin: false,
        isOidc: false,
        passwordHash: "hash",
      },
    ],
  ]);
  state.unlockedUsers = new Set(["admin1", "target1"]);
  state.updates = [];
  state.auditCalls = [];
  state.rolePermissions = new Map();
});

async function asHelpdesk(): Promise<void> {
  const { PermissionManager } =
    await import("../../../rbac/permission-manager.js");
  state.users.set("help1", {
    id: "help1",
    username: "help",
    isAdmin: false,
    isOidc: false,
    passwordHash: "hash",
  });
  state.rolePermissions.set("help1", [
    "admin.users.view",
    "admin.users.manage",
  ]);
  PermissionManager.getInstance().invalidateUserPermissionCache("help1");
  state.currentUserId = "help1";
}

describe("delegated user management", () => {
  it("shows account details to someone with admin.users.view", async () => {
    await asHelpdesk();
    const res = await invoke("get", "/list");
    expect(res.statusCode).toBe(200);
    const users = res.jsonBody?.users as Record<string, unknown>[];
    expect(users.find((u) => u.userId === "target1")).toHaveProperty(
      "data_unlocked",
    );
  });

  it("refuses to reset an admin's password for a non-admin", async () => {
    await asHelpdesk();
    const res = await invoke("post", "/admin/reset-password", {
      body: { userId: "admin1", newPassword: "Another-pass-123!" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("lets a non-admin reset a normal user's second factors", async () => {
    await asHelpdesk();
    const res = await invoke("delete", "/admin/:userId/second-factors", {
      params: { userId: "target1" },
    });
    expect(res.statusCode).toBe(200);
  });

  it("still refuses make-admin to a non-admin", async () => {
    await asHelpdesk();
    const res = await invoke("post", "/make-admin", {
      body: { userId: "target1" },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("GET /list", () => {
  it("includes data_unlocked and second_factor_enabled for admin callers", async () => {
    state.secondFactors = [
      { userId: "target1", pluginId: "totp", factorId: "totp" },
    ];
    const res = await invoke("get", "/list");
    expect(res.statusCode).toBe(200);
    const users = (res.jsonBody as { users: Record<string, unknown>[] }).users;
    const target = users.find((u) => u.userId === "target1")!;
    expect(target.data_unlocked).toBe(true);
    expect(target.second_factor_enabled).toBe(true);
    const locked = users.find((u) => u.userId === "locked1")!;
    expect(locked.data_unlocked).toBe(false);
    expect(locked.second_factor_enabled).toBe(false);
  });

  it("omits management fields for non-admin callers", async () => {
    state.currentUserId = "target1";
    const res = await invoke("get", "/list");
    const users = (res.jsonBody as { users: Record<string, unknown>[] }).users;
    expect(users[0].data_unlocked).toBeUndefined();
    expect(users[0].second_factor_enabled).toBeUndefined();
  });

  it("returns every user when no limit is given", async () => {
    // The share pickers depend on this: they fetch once and filter locally.
    const res = await invoke("get", "/list");
    const body = res.jsonBody as {
      users: unknown[];
      limit?: number;
      total: number;
    };
    expect(body.users).toHaveLength(3);
    expect(body.total).toBe(3);
    expect(body.limit).toBeUndefined();
  });

  it("returns one page and the full total when a limit is given", async () => {
    const res = await invoke("get", "/list", { query: { limit: "2" } });
    const body = res.jsonBody as {
      users: unknown[];
      total: number;
      limit: number;
      offset: number;
    };
    expect(body.users).toHaveLength(2);
    expect(body.total).toBe(3);
    expect(body.limit).toBe(2);
    expect(body.offset).toBe(0);
  });

  it("pages with an offset", async () => {
    const res = await invoke("get", "/list", {
      query: { limit: "2", offset: "2" },
    });
    const body = res.jsonBody as { users: unknown[]; total: number };
    expect(body.users).toHaveLength(1);
    expect(body.total).toBe(3);
  });

  it("filters by search term without a limit", async () => {
    const res = await invoke("get", "/list", { query: { search: "lock" } });
    const body = res.jsonBody as {
      users: { username: string }[];
      total: number;
    };
    expect(body.users.map((u) => u.username)).toEqual(["locked"]);
    expect(body.total).toBe(1);
  });

  it("caps an oversized page size", async () => {
    const res = await invoke("get", "/list", { query: { limit: "100000" } });
    expect((res.jsonBody as { limit: number }).limit).toBe(500);
  });

  it("ignores a non-numeric limit and returns the full list", async () => {
    const res = await invoke("get", "/list", { query: { limit: "abc" } });
    const body = res.jsonBody as { users: unknown[]; limit?: number };
    expect(body.users).toHaveLength(3);
    expect(body.limit).toBeUndefined();
  });
});

describe("GET /admin/export/:userId", () => {
  it("423s when the target's data is locked", async () => {
    const res = await invoke("get", "/admin/export/:userId", {
      params: { userId: "locked1" },
    });
    expect(res.statusCode).toBe(423);
    expect((res.jsonBody as { code?: string }).code).toBe("TARGET_DATA_LOCKED");
  });

  it("403s when the caller is not an admin", async () => {
    state.currentUserId = "target1";
    const res = await invoke("get", "/admin/export/:userId", {
      params: { userId: "admin1" },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("DELETE /admin/:userId/second-factors", () => {
  it("clears every factor, including one whose plugin is gone, and audits", async () => {
    const reset = vi.fn(async () => {});
    const dispose = registerSecondFactor({
      id: "totp",
      pluginId: "totp",
      labelKey: "factor",
      isEnrolled: async () => false,
      verify: async () => false,
      reset,
    });
    state.secondFactors = [
      { userId: "target1", pluginId: "totp", factorId: "totp" },
      { userId: "target1", pluginId: "gone-plugin", factorId: "yubikey" },
      { userId: "locked1", pluginId: "totp", factorId: "totp" },
    ];
    const res = await invoke("delete", "/admin/:userId/second-factors", {
      params: { userId: "target1" },
    });
    dispose();
    expect(res.statusCode).toBe(200);
    expect(state.secondFactors).toEqual([
      { userId: "locked1", pluginId: "totp", factorId: "totp" },
    ]);
    expect(state.trustedDevicesCleared).toContain("target1");
    // The running plugin's own reset dropped its secret.
    expect(reset).toHaveBeenCalledWith("target1");
    const audit = state.auditCalls.find(
      (c) => c.action === "admin_reset_second_factors",
    );
    expect(audit).toMatchObject({ resourceId: "target1", success: true });
    expect(JSON.parse(audit!.details as string).removed).toEqual(
      expect.arrayContaining([
        { pluginId: "gone-plugin", factorId: "yubikey" },
      ]),
    );
  });

  it("lists factors with their availability", async () => {
    state.secondFactors = [
      { userId: "target1", pluginId: "gone-plugin", factorId: "yubikey" },
    ];
    const res = await invoke("get", "/admin/:userId/second-factors", {
      params: { userId: "target1" },
    });
    expect(res.statusCode).toBe(200);
    expect((res.jsonBody as { factors: unknown[] }).factors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ factorId: "yubikey", available: false }),
      ]),
    );
  });

  it("403s when the caller is not an admin", async () => {
    state.currentUserId = "target1";
    const res = await invoke("delete", "/admin/:userId/second-factors", {
      params: { userId: "locked1" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("404s for an unknown target", async () => {
    const res = await invoke("delete", "/admin/:userId/second-factors", {
      params: { userId: "ghost" },
    });
    expect(res.statusCode).toBe(404);
  });
});

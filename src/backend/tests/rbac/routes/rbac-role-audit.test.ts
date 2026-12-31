import express from "express";
import type { AddressInfo } from "net";
import type { Server } from "http";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const audit = vi.hoisted(() => ({ logAudit: vi.fn(async () => {}) }));
const caller = vi.hoisted(() => ({
  admin: true,
  held: [] as string[],
  role: {
    id: 7,
    name: "ops",
    displayName: "Ops",
    isSystem: false,
    permissions: null as string | null,
  },
}));

vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: audit.logAudit,
  getAuditUsername: async () => "root",
  getRequestMeta: () => ({ ipAddress: "127.0.0.1", userAgent: "test" }),
}));

vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      createAuthMiddleware:
        () => (req: { userId?: string }, _res: unknown, next: () => void) => {
          req.userId = "admin-1";
          next();
        },
      createDataAccessMiddleware:
        () => (_req: unknown, _res: unknown, next: () => void) =>
          next(),
    }),
  },
}));

vi.mock("../../../rbac/permission-manager.js", () => ({
  SHARE_PERMISSION_LEVELS: ["connect", "view", "edit", "manage"],
  PermissionManager: {
    getInstance: () => ({
      requirePermission:
        () => (_req: unknown, _res: unknown, next: () => void) =>
          next(),
      requireAdmin: () => (_req: unknown, _res: unknown, next: () => void) =>
        next(),
      invalidateUserPermissionCache: vi.fn(),
      isAdmin: async () => caller.admin,
      hasPermission: async (_userId: string, permission: string) =>
        caller.admin || caller.held.includes(permission),
    }),
  },
}));

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentRoleRepository: () => ({
    findRoleByName: async () => null,
    createRole: async () => 7,
    findRoleById: async () => caller.role,
    updateRole: async () => undefined,
    listRoleUserIds: async () => ["u2"],
    deleteRole: async () => ({ deletedUserIds: ["u2"] }),
    findUserRole: async () => null,
    assignRoleToUser: async () => undefined,
    removeRoleFromUser: async () => undefined,
    listUserRoleIds: async () => [],
    listUserRolePermissions: async () => [],
  }),
  createCurrentUserRepository: () => ({
    findById: async () => ({ id: "u2", username: "bob" }),
  }),
  createCurrentRbacAccessRepository: () => ({
    listHostIdsGrantedBy: async () => [],
  }),
  createCurrentCredentialAccessRepository: () => ({
    listCredentialIdsGrantedBy: async () => [],
  }),
  createCurrentAccessReviewRepository: () => ({
    list: async () => [
      {
        kind: "host",
        accessId: 1,
        targetId: "1",
        targetName: "=HYPERLINK(1)",
        ownerId: "o",
        ownerUsername: "owner",
        granteeUserId: "u2",
        granteeUsername: 'bob "b"',
        granteeRoleId: null,
        granteeRoleName: null,
        permissionLevel: "view",
        grantedBy: "o",
        grantedByUsername: "owner",
        createdAt: "2026-11-01T00:00:00.000Z",
        expiresAt: null,
        lastAccessedAt: null,
      },
    ],
  }),
  createCurrentSharedHostSecretsRepository: () => ({
    deleteForRoleMember: async () => undefined,
  }),
  createCurrentSharedCredentialSecretsRepository: () => ({
    deleteForRoleMember: async () => undefined,
  }),
}));

vi.mock("../../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: {
    getInstance: () => ({ snapshotForRoleMember: async () => undefined }),
  },
}));
vi.mock("../../../rbac/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: {
    getInstance: () => ({ snapshotForRoleMember: async () => undefined }),
  },
}));

const { default: rbacRouter } = await import("../../../rbac/routes/rbac.js");

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/rbac", rbacRouter);
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => {
  audit.logAudit.mockClear();
  caller.admin = true;
  caller.held = [];
  caller.role = {
    id: 7,
    name: "ops",
    displayName: "Ops",
    isSystem: false,
    permissions: null,
  };
});

async function call(method: string, path: string, body?: unknown) {
  return fetch(`${baseUrl}/rbac${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function lastAudit() {
  const calls = audit.logAudit.mock.calls as unknown as Array<
    [Record<string, unknown>]
  >;
  return calls[calls.length - 1]?.[0];
}

describe("role changes are audited", () => {
  it("on create", async () => {
    const res = await call("POST", "/roles", {
      name: "ops",
      displayName: "Ops",
    });
    expect(res.status).toBe(201);
    expect(lastAudit()).toMatchObject({
      action: "create_role",
      resourceType: "role",
      resourceId: "7",
      resourceName: "ops",
      userId: "admin-1",
    });
  });

  it("on a permission change, naming the permissions", async () => {
    const res = await call("PUT", "/roles/7", {
      permissions: ["admin.users.manage"],
    });
    expect(res.status).toBe(200);
    expect(lastAudit()).toMatchObject({ action: "update_role" });
    expect(JSON.parse(String(lastAudit()?.details))).toEqual({
      permissions: ["admin.users.manage"],
    });
  });

  it("on delete", async () => {
    expect((await call("DELETE", "/roles/7")).status).toBe(200);
    expect(lastAudit()).toMatchObject({ action: "delete_role" });
  });

  it("on assign and remove", async () => {
    expect((await call("POST", "/users/u2/roles", { roleId: 7 })).status).toBe(
      200,
    );
    expect(lastAudit()).toMatchObject({
      action: "assign_role",
      details: JSON.stringify({ targetUserId: "u2", targetUsername: "bob" }),
    });
    expect((await call("DELETE", "/users/u2/roles/7")).status).toBe(200);
    expect(lastAudit()).toMatchObject({ action: "remove_role" });
  });
});

describe("role permission limits", () => {
  it("keeps the admin role's permissions fixed", async () => {
    caller.role = { ...caller.role, name: "admin", isSystem: true };
    const res = await call("PUT", "/roles/7", { permissions: ["hosts.view"] });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("ADMIN_ROLE_FIXED");
  });

  it("lets a non-admin role manager grant only what they hold", async () => {
    caller.admin = false;
    caller.held = ["admin.roles.manage", "hosts.view"];
    expect(
      (await call("PUT", "/roles/7", { permissions: ["hosts.view"] })).status,
    ).toBe(200);
    const res = await call("PUT", "/roles/7", { permissions: ["*"] });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("PERMISSION_NOT_HELD");
  });

  it("keeps a non-admin from handing out a role above their rights", async () => {
    caller.admin = false;
    caller.held = ["admin.roles.manage"];
    caller.role = { ...caller.role, permissions: '["admin.plugins.manage"]' };
    const res = await call("POST", "/users/u2/roles", { roleId: 7 });
    expect(res.status).toBe(403);
  });
});

describe("access review", () => {
  it("lists shares as JSON with paging", async () => {
    const res = await call("GET", "/access-review?limit=10");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(1);
    expect(body.shares[0].granteeUsername).toBe('bob "b"');
  });

  it("exports CSV with formulas made harmless", async () => {
    const res = await call("GET", "/access-review?format=csv");
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    const [header, row] = text.split("\r\n");
    expect(header.startsWith("kind,target,owner")).toBe(true);
    expect(row).toContain(`"'=HYPERLINK(1)"`);
    expect(row).toContain(`"bob ""b"""`);
  });
});

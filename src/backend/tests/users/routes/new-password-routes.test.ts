/**
 * Every route that sets an account password asks the password rules first,
 * and a refused password changes nothing.
 */
import express, { type RequestHandler } from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashToken } from "../../../crypto/token-hash.js";

const h = vi.hoisted(() => ({
  written: [] as string[],
  user: {
    id: "u1",
    username: "alice",
    isAdmin: true,
    isExternal: false,
    passwordHash: "old",
  },
}));

vi.mock("../../../logging/logger.js", () => {
  const log = {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
    debug: vi.fn(),
  };
  return {
    authLogger: log,
    databaseLogger: log,
    logger: log,
    systemLogger: log,
  };
});
vi.mock("../../../database/db/index.js", () => ({ db: {} }));
vi.mock("../../../auth/passwords.js", () => ({
  answerIfBusy: () => false,
  PasswordBusyError: class extends Error {},
  hashPassword: async (password: string) => `hash:${password}`,
  verifyPassword: async () => true,
}));
vi.mock("../../../auth/auth-manager.js", () => ({
  AuthManager: {
    getInstance: () => ({
      registerUser: async () => {},
      changeUserPassword: async () => true,
      logoutUser: async () => {},
      isUserUnlocked: () => true,
    }),
  },
}));
vi.mock("../../../auth/user-admin-access.js", () => ({
  actorHas: async () => true,
  canManageAccount: async () => true,
  canViewUsers: async () => true,
  USERS_MANAGE: "admin.users.manage",
}));
vi.mock("../../../audit/audit-logger.js", () => ({
  logAudit: async () => {},
  getAuditUsername: async (id: string) => id,
  getRequestMeta: () => ({ ipAddress: "", userAgent: "" }),
}));
vi.mock("../../../database/database-save-trigger.js", () => ({
  DatabaseSaveTrigger: { forceSave: async () => {} },
}));
vi.mock("../../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: (key: string) =>
    key === "password_min_length" ? "12" : null,
  createCurrentSettingsRepository: () => ({
    getBoolean: async () => true,
    get: async (key: string) =>
      key.startsWith("temp_reset_token_")
        ? JSON.stringify({
            id: "r1",
            hash: hashToken("tok"),
            expiresAt: Date.now() + 60_000,
          })
        : null,
    set: async () => {},
    delete: async () => {},
  }),
  createCurrentUserRepository: () => ({
    findById: async () => h.user,
    findByUsername: async (name: string) =>
      name === h.user.username ? h.user : null,
    create: async (row: { passwordHash: string }) => {
      h.written.push(row.passwordHash);
    },
    createFirstLocalUser: async (row: { passwordHash: string }) => {
      h.written.push(row.passwordHash);
      return { isFirstUser: false };
    },
    update: async (_id: string, row: { passwordHash: string }) => {
      h.written.push(row.passwordHash);
    },
    delete: async () => true,
  }),
  createCurrentRoleRepository: () => ({
    assignRoleNameToUser: async () => true,
  }),
  createCurrentUserInviteRepository: () => ({
    findByTokenHash: async (hash: string) =>
      hash === hashToken("inv")
        ? {
            id: "i1",
            roleIds: null,
            makeAdmin: false,
            maxUses: 1,
            uses: 0,
            createdBy: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            revokedAt: null,
          }
        : null,
    claimUse: async () => true,
    releaseUse: async () => {},
  }),
}));

const { registerLocalLoginRoutes } =
  await import("../../../auth/routes/local-login-routes.js");
const { registerUserAdminAccountRoutes } =
  await import("../../../users/routes/user-admin-account-routes.js");
const { registerChangePasswordRoute } =
  await import("../../../users/routes/user-account-routes.js");
const { registerUserInviteRoutes } =
  await import("../../../users/routes/user-invite-routes.js");
const { registerUserPasswordResetRoutes } =
  await import("../../../users/routes/user-password-reset-routes.js");
const { AuthManager } = await import("../../../auth/auth-manager.js");

const authenticate: RequestHandler = (req, _res, next) => {
  (req as unknown as { userId: string }).userId = "u1";
  next();
};
const router = express.Router();
registerLocalLoginRoutes(router, authenticate);
registerUserAdminAccountRoutes(router, authenticate);
registerChangePasswordRoute(router, authenticate);
registerUserInviteRoutes(router, authenticate);
registerUserPasswordResetRoutes(router, {
  authManager: AuthManager.getInstance(),
});
const app = express().use(express.json()).use("/users", router);

const SETTERS: Array<[string, (password: string) => object]> = [
  ["/users/create", (password) => ({ username: "bob", password })],
  ["/users/admin-create", (password) => ({ username: "bob", password })],
  [
    "/users/invites/redeem/inv/accept",
    (password) => ({ username: "bob", password }),
  ],
  [
    "/users/admin/reset-password",
    (newPassword) => ({ userId: "u1", newPassword }),
  ],
  [
    "/users/change-password",
    (newPassword) => ({ oldPassword: "short", newPassword }),
  ],
  [
    "/users/complete-reset",
    (newPassword) => ({ username: "alice", tempToken: "tok", newPassword }),
  ],
];

beforeEach(() => {
  h.written = [];
});

describe.each(SETTERS)("%s", (path, body) => {
  it("refuses a password that breaks the server's rules", async () => {
    const res = await request(app).post(path).send(body("only-eleven"));
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: "PASSWORD_TOO_SHORT",
      minLength: 12,
    });
    expect(h.written).toEqual([]);
  });

  it("saves one that fits, hashed", async () => {
    const res = await request(app).post(path).send(body("twelve-chars"));
    expect(res.status).toBe(200);
    expect(h.written).toEqual(["hash:twelve-chars"]);
  });
});

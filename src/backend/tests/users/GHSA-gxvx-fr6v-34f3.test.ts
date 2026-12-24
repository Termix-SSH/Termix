import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Request } from "express";

type Maker = { id: string; isAdmin: boolean; disabledAt: string | null };

const state = vi.hoisted(() => ({
  makers: new Map<string, { id: string; isAdmin: boolean }>(),
  invite: { createdBy: "maker" as string | null, makeAdmin: false },
  created: [] as string[],
  promoted: [] as string[],
}));

vi.mock("../../database/repositories/factory.js", () => ({
  getCurrentSettingValue: () => null,
  createCurrentUserRepository: () => ({
    findById: async (id: string) => state.makers.get(id) ?? null,
    findByUsername: async () => null,
    create: async ({ id }: { id: string }) => state.created.push(id),
    delete: async () => {},
  }),
  createCurrentUserInviteRepository: () => ({
    findByTokenHash: async () => ({
      id: "invite",
      roleIds: null,
      maxUses: 1,
      uses: 0,
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      ...state.invite,
    }),
    claimUse: async () => true,
    releaseUse: async () => {},
  }),
  createCurrentRoleRepository: () => ({ assignRoleNameToUser: async () => {} }),
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({
      isAdmin: async (id: string) => !!state.makers.get(id)?.isAdmin,
      hasPermission: async (id: string) => !!state.makers.get(id)?.isAdmin,
      invalidateUserPermissionCache: () => {},
    }),
  },
}));
vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: { getInstance: () => ({ registerUser: async () => {} }) },
}));
vi.mock("../../auth/admin-holds.js", () => ({
  getHoldSettings: async () => ({ active: false, minutes: 0 }),
  createHold: async () => ({}),
}));
vi.mock("../../users/admin-role.js", () => ({
  promoteToAdmin: async (_maker: string, id: string) => state.promoted.push(id),
}));
vi.mock("../../audit/audit-logger.js", () => ({
  getAuditUsername: async () => "",
  getRequestMeta: () => ({}),
  logAudit: async () => {},
}));
vi.mock("../../database/database-save-trigger.js", () => ({
  DatabaseSaveTrigger: { forceSave: async () => {} },
}));

const { acceptInvite } = await import("../../users/invites.js");

const accept = async () =>
  (await acceptInvite({} as Request, "tmi_x", "new", "Long-pass-123!")).status;

describe("GHSA-gxvx-fr6v-34f3 an invite ends with its maker's rights", () => {
  let maker: Maker;

  beforeEach(() => {
    maker = { id: "maker", isAdmin: true, disabledAt: null };
    state.makers = new Map([["maker", maker]]);
    state.invite = { createdBy: "maker", makeAdmin: false };
    state.created = [];
    state.promoted = [];
  });

  it.each([false, true])("works while they may invite (%s)", async (admin) => {
    state.invite.makeAdmin = admin;
    expect(await accept()).toBe(200);
    expect(state.promoted).toEqual(admin ? state.created : []);
  });

  it.each([
    ["is no longer an admin", () => (maker.isAdmin = false)],
    ["is turned off", () => (maker.disabledAt = "2026-01-01T00:00:00.000Z")],
    ["is deleted", () => state.makers.clear()],
    ["is not known", () => (state.invite.createdBy = null)],
  ])("stops when the maker %s", async (_when, change) => {
    state.invite.makeAdmin = true;
    change();
    expect(await accept()).toBe(404);
    expect(state.created).toEqual([]);
  });
});

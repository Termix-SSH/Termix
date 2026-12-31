import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthManager } from "../../../auth/auth-manager.js";

const calls = vi.hoisted(() => ({
  userUpdates: [] as Array<[string, Record<string, unknown>]>,
  deletedFor: [] as string[],
  rotatedFor: [] as string[],
  legacyWrapsDeletedFor: [] as string[],
  dataWipedEvents: [] as Array<{ userId: string }>,
  secondFactorsReset: [] as string[],
}));

function deletingRepo(label: string) {
  return () => ({
    deleteByUserId: async (userId: string) => {
      calls.deletedFor.push(`${label}:${userId}`);
      return 0;
    },
  });
}

function copiesRepo(label: string) {
  return () => ({
    deleteByTargetUserId: async (userId: string) => {
      calls.deletedFor.push(`${label}:${userId}`);
    },
  });
}

vi.mock("../../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({
    update: async (userId: string, update: Record<string, unknown>) => {
      calls.userUpdates.push([userId, update]);
      return { id: userId };
    },
  }),
  createCurrentSettingsRepository: () => ({}),
  createCurrentSshCredentialUsageRepository: deletingRepo("usage"),
  createCurrentHostRepository: deletingRepo("hosts"),
  createCurrentTrashRepository: deletingRepo("trash"),
  createCurrentCredentialRepository: deletingRepo("credentials"),
  createCurrentHostSourceRepository: deletingRepo("host sources"),
  createCurrentSharedHostSecretsRepository: copiesRepo("host copies"),
  createCurrentSharedCredentialSecretsRepository:
    copiesRepo("credential copies"),
}));

vi.mock("../../../plugins/activity-provider.js", () => ({
  recentActivity: {
    deleteByUserId: async (userId: string) => {
      calls.deletedFor.push(`activity:${userId}`);
    },
  },
}));

vi.mock("../../../plugins/events.js", () => ({
  pluginEvents: {
    emit: (_topic: string, payload: { userId: string }) => {
      calls.dataWipedEvents.push(payload);
    },
  },
  TOPICS: { userDataWiped: "user.data_wiped" },
}));

vi.mock("../../../crypto/user-keys.js", () => ({
  UserKeyManager: {
    getInstance: () => ({
      rotateUserDEK: async (userId: string) => {
        calls.rotatedFor.push(userId);
        return Buffer.alloc(32);
      },
    }),
  },
}));

vi.mock("../../../crypto/migration/dek-migration.js", () => ({
  deleteLegacyWraps: async (userId: string) => {
    calls.legacyWrapsDeletedFor.push(userId);
  },
}));

vi.mock("../../../auth/second-factor-admin.js", () => ({
  resetUserSecondFactors: async (userId: string) => {
    calls.secondFactorsReset.push(userId);
    return [];
  },
}));

import { resetUserPassword } from "../../../users/routes/user-password-reset-routes.js";

function fakeAuthManager(unlocked: boolean): AuthManager {
  return {
    isUserUnlocked: () => unlocked,
    logoutUser: vi.fn(async () => {}),
  } as unknown as AuthManager;
}

beforeEach(() => {
  calls.userUpdates = [];
  calls.secondFactorsReset = [];
  calls.deletedFor = [];
  calls.rotatedFor = [];
  calls.legacyWrapsDeletedFor = [];
  calls.dataWipedEvents = [];
});

describe("resetUserPassword", () => {
  it("preserves data for users with a server-wrapped key", async () => {
    const outcome = await resetUserPassword(fakeAuthManager(true), {
      userId: "user-1",
      username: "alice",
      newPassword: "new-password",
      confirmDataWipe: false,
    });

    expect(outcome).toEqual({ status: "reset", dataWiped: false });
    expect(calls.userUpdates).toHaveLength(1);
    expect(calls.userUpdates[0][1]).toHaveProperty("passwordHash");
    expect(calls.deletedFor).toEqual([]);
    expect(calls.rotatedFor).toEqual([]);
  });

  it("requires explicit consent before wiping an unmigrated user", async () => {
    const outcome = await resetUserPassword(fakeAuthManager(false), {
      userId: "user-1",
      username: "alice",
      newPassword: "new-password",
      confirmDataWipe: false,
    });

    expect(outcome).toEqual({ status: "wipe_confirmation_required" });
    expect(calls.userUpdates).toEqual([]);
    expect(calls.deletedFor).toEqual([]);
  });

  it("wipes data and rotates the key when consent is given", async () => {
    const outcome = await resetUserPassword(fakeAuthManager(false), {
      userId: "user-1",
      username: "alice",
      newPassword: "new-password",
      confirmDataWipe: true,
    });

    expect(outcome).toEqual({ status: "reset", dataWiped: true });
    expect(calls.deletedFor).toEqual([
      "usage:user-1",
      "activity:user-1",
      "hosts:user-1",
      "credentials:user-1",
      "host sources:user-1",
      "trash:user-1",
      "host copies:user-1",
      "credential copies:user-1",
    ]);
    expect(calls.dataWipedEvents).toEqual([{ userId: "user-1" }]);
    expect(calls.rotatedFor).toEqual(["user-1"]);
    expect(calls.legacyWrapsDeletedFor).toEqual(["user-1"]);
    expect(calls.secondFactorsReset).toEqual(["user-1"]);
  });
});

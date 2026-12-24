import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  roleIds: [] as number[],
  ok: true,
  copies: [] as string[],
}));

vi.mock("../../database/repositories/factory.js", async (original) => ({
  ...(await original<object>()),
  createCurrentRoleRepository: () => ({
    listUserRoleIds: async () => state.roleIds,
  }),
}));
const copier = (kind: string) => ({
  getInstance: () => ({
    snapshotForRoleMember: async (roleId: number) => {
      state.copies.push(`${kind}:${roleId}`);
      return state.ok;
    },
  }),
});
vi.mock("../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: copier("hosts"),
}));
vi.mock("../../rbac/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: copier("credentials"),
}));

const { syncSharedCredentialsForUserRoles } =
  await import("../../auth/session-issuer.js");

async function signIn(userId: string): Promise<string[]> {
  state.copies = [];
  await syncSharedCredentialsForUserRoles(userId, "test");
  return state.copies;
}

describe("shared logins copied at sign in", () => {
  beforeEach(() => {
    state.ok = true;
  });

  it("copies once, and again when the roles change", async () => {
    state.roleIds = [3];
    expect(await signIn("a")).toEqual(["hosts:3", "credentials:3"]);
    expect(await signIn("a")).toEqual([]);
    state.roleIds = [4, 3];
    expect(await signIn("a")).toHaveLength(4);
    state.roleIds = [];
    expect(await signIn("a")).toEqual([]);
    state.roleIds = [3, 4];
    expect(await signIn("a")).toHaveLength(4);
  });

  it("tries again after a copy that failed", async () => {
    state.roleIds = [3];
    state.ok = false;
    expect(await signIn("b")).toHaveLength(2);
    state.ok = true;
    expect(await signIn("b")).toHaveLength(2);
    expect(await signIn("b")).toEqual([]);
  });
});

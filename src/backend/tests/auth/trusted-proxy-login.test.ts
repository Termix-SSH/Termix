import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createAuthState,
  fakeAuthManager,
  fakeRequest,
  type AuthState,
} from "./auth-test-helpers.js";

const h = vi.hoisted(() => ({
  state: null as unknown as AuthState,
  manager: null as unknown as ReturnType<
    typeof import("./auth-test-helpers.js").fakeAuthManager
  >,
  emit: vi.fn(),
}));

vi.mock("../../database/repositories/factory.js", async () => {
  const helpers = await import("./auth-test-helpers.js");
  const names = Object.keys(helpers.fakeFactory(helpers.createAuthState()));
  return Object.fromEntries(
    names.map((name) => [
      name,
      (...args: unknown[]) =>
        (
          helpers.fakeFactory(h.state) as Record<
            string,
            (...a: unknown[]) => unknown
          >
        )[name](...args),
    ]),
  );
});
vi.mock("../../auth/auth-manager.js", () => ({
  AuthManager: {
    // Read once when the module loads, so it hands on to each test's own.
    getInstance: () =>
      new Proxy({}, { get: (_target, key) => Reflect.get(h.manager, key) }),
  },
}));
vi.mock("../../auth/jwt.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readToken: () => ({ sessionId: "s1" }),
}));
vi.mock("../../audit/audit-logger.js", () => ({
  logAudit: async (entry: Record<string, unknown>) => {
    h.state.audits.push(entry);
  },
  getRequestMeta: () => ({ ipAddress: "10.0.0.1", userAgent: "test" }),
}));
vi.mock("../../hosts/internal-events.js", () => ({
  emitInternalEvent: h.emit,
}));
vi.mock("../../rbac/permission-manager.js", () => ({
  PermissionManager: {
    getInstance: () => ({ invalidateUserPermissionCache: vi.fn() }),
  },
}));
vi.mock("../../rbac/role-grants.js", () => ({ takeRoleFromUser: vi.fn() }));
vi.mock("../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: {
    getInstance: () => ({ snapshotForUserRoles: async () => {} }),
  },
}));
vi.mock("../../rbac/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: {
    getInstance: () => ({ snapshotForUserRoles: async () => {} }),
  },
}));
vi.mock("../../auth/routes/auth-routes.js", () => ({
  listExternalLoginMethods: async () => [],
}));

const { loginProxyUser } = await import("../../auth/trusted-proxy-login.js");

const config = { roleMap: new Map([["ops", ["operator"]]]) } as never;
const login = () =>
  loginProxyUser(fakeRequest() as never, config, "alice", ["operator"]);

beforeEach(() => {
  h.state = createAuthState();
  h.manager = fakeAuthManager(h.state);
  h.emit.mockReset();
  h.state.users.set("u1", {
    id: "u1",
    username: "alice",
    passwordHash: "x",
    isAdmin: false,
  });
  h.state.roles.push({ userId: "someone", roleName: "operator" });
});

describe("trusted proxy login", () => {
  it("signs the user in, gives the mapped role and tells listeners", async () => {
    const result = await login();
    expect(result).toHaveProperty("token");
    expect(h.state.roles).toContainEqual({
      userId: "u1",
      roleName: "operator",
    });
    expect(h.emit).toHaveBeenCalledWith(
      "user_login",
      "u1",
      undefined,
      expect.objectContaining({ methodId: "proxy", ipAddress: "10.0.0.1" }),
    );
  });

  it("refuses a turned off account and leaves its roles alone", async () => {
    h.state.users.get("u1")!.disabledAt = "2026-01-01";
    expect(await login()).toMatchObject({
      status: 403,
      error: expect.stringContaining("turned off"),
    });
    expect(h.state.roles.some((role) => role.userId === "u1")).toBe(false);
    expect(h.manager.generateJWTToken).not.toHaveBeenCalled();
  });

  it("makes a user an admin while the proxy's roles map to admin", async () => {
    const map = new Map([
      ["bosses", ["admin"]],
      ["staff", ["user"]],
    ]);
    const as = (role: string) =>
      loginProxyUser(
        fakeRequest() as never,
        { roleMap: map } as never,
        "alice",
        [role],
      );
    h.state.users.set("u0", {
      id: "u0",
      username: "root",
      passwordHash: "x",
      isAdmin: true,
    });
    h.state.roles.push(
      { userId: "u0", roleName: "admin" },
      { userId: "u0", roleName: "user" },
    );
    expect(await as("admin")).toMatchObject({ userRecord: { isAdmin: true } });
    expect(h.state.users.get("u1")!.isAdmin).toBe(true);
    expect(await as("user")).toMatchObject({ userRecord: { isAdmin: false } });
    expect(h.state.users.get("u1")!.isAdmin).toBe(false);
  });

  it("keeps the last admin", async () => {
    h.state.users.get("u1")!.isAdmin = true;
    h.state.roles.push({ userId: "u1", roleName: "admin" });
    h.state.roles.push({ userId: "someone", roleName: "user" });
    const result = await loginProxyUser(
      fakeRequest() as never,
      {
        roleMap: new Map([
          ["bosses", ["admin"]],
          ["staff", ["user"]],
        ]),
      } as never,
      "alice",
      ["user"],
    );
    expect(result).toHaveProperty("token");
    expect(h.state.users.get("u1")!.isAdmin).toBe(true);
  });

  it("refuses a user nobody made here", async () => {
    h.state.users.clear();
    expect(await login()).toMatchObject({ status: 403 });
  });
});

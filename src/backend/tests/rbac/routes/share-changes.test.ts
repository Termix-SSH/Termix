/** Share routes over the real tables: who may change one, and what is logged. */
import type Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../../fixtures/real-database.js";
import { serveRoutes } from "../../fixtures/real-routes.js";
import { userEvents } from "../../../http/user-events.js";

vi.mock("../../../auth/auth-manager.js", async () =>
  (await import("../../fixtures/real-routes.js")).signedInAs(),
);
const snapshots = vi.hoisted(() => ({
  getInstance: () => ({
    snapshotForUser: async () => undefined,
    snapshotForRole: async () => undefined,
  }),
}));
vi.mock("../../../rbac/shared-host-secrets-manager.js", () => ({
  SharedHostSecretsManager: snapshots,
}));
vi.mock("../../../rbac/shared-credential-secrets-manager.js", () => ({
  SharedCredentialSecretsManager: snapshots,
}));

const { default: rbacRouter } = await import("../../../rbac/routes/rbac.js");
const { endLostAccess, startConnectionUpkeep } =
  await import("../../../hosts/connection-upkeep.js");
const { trackConnection } = await import("../../../hosts/open-connections.js");
const { PermissionManager } =
  await import("../../../rbac/permission-manager.js");
startConnectionUpkeep();

const USERS = ["owner", "alice", "bob", "carol"];
let sqlite: Database.Database;
let closeDatabase: () => Promise<void>;
let server: Awaited<ReturnType<typeof serveRoutes>>;

beforeEach(async () => {
  ({ sqlite, close: closeDatabase } = await openRealDatabase());
  addUsers(sqlite, ...USERS);
  sqlite.exec(`
    INSERT INTO roles (id, name, display_name, is_system, permissions)
    VALUES (70, 'people', 'People', 0, '["hosts.*","credentials.*"]'),
           (71, 'team', 'Team', 0, '[]');
    INSERT INTO ssh_data (id, user_id, name, ip, port, username, auth_type, folder)
    VALUES (1, 'owner', 'web', '10.0.0.1', 22, 'root', 'password', 'Prod');
    INSERT INTO ssh_credentials (id, user_id, name, auth_type)
    VALUES (1, 'owner', 'key', 'password');
  `);
  for (const id of USERS) {
    sqlite
      .prepare("INSERT INTO user_roles (user_id, role_id) VALUES (?, 70)")
      .run(id);
    PermissionManager.getInstance().invalidateUserPermissionCache(id);
  }
  server = await serveRoutes({ "/rbac": rbacRouter });
});
afterEach(async () => {
  await server.close();
  await closeDatabase();
});

const share = (
  by: string,
  to: string,
  permissionLevel: string,
  durationHours?: number,
) =>
  server.call(by, "POST", "/rbac/host/1/share", {
    targets: [{ type: "user", id: to }],
    permissionLevel,
    durationHours,
  });
const access = (user: string) =>
  sqlite.prepare("SELECT * FROM host_access WHERE user_id = ?").get(user) as
    | { id: number; permission_level: string; expires_at: string | null }
    | undefined;
const logged = () =>
  sqlite
    .prepare("SELECT username, action, resource_id, details FROM audit_logs")
    .all() as Record<string, string>[];

describe("host shares", () => {
  it("are logged when made, changed and taken away", async () => {
    expect((await share("owner", "alice", "view", 5)).status).toBe(200);
    const { id, expires_at } = access("alice")!;
    expect(expires_at).not.toBeNull();
    const changed = await server.call(
      "owner",
      "PATCH",
      `/rbac/host/1/access/${id}`,
      { permissionLevel: "edit", durationHours: null },
    );
    expect(changed.body).toMatchObject({ success: true, expiresAt: null });
    expect(access("alice")).toMatchObject({
      permission_level: "edit",
      expires_at: null,
    });
    expect(
      (await server.call("owner", "DELETE", `/rbac/host/1/access/${id}`))
        .status,
    ).toBe(200);
    expect(access("alice")).toBeUndefined();

    const entries = logged();
    expect(entries.map((e) => [e.username, e.action, e.resource_id])).toEqual([
      ["owner", "host_share", "1"],
      ["owner", "host_share_change", "1"],
      ["owner", "host_unshare", "1"],
    ]);
    expect(JSON.parse(entries[2].details)).toEqual({ userId: "alice" });
  });

  it("are changed only by someone who may still share hosts", async () => {
    await share("owner", "alice", "manage");
    await share("owner", "bob", "view");
    sqlite.exec("DELETE FROM user_roles WHERE user_id = 'alice'");
    PermissionManager.getInstance().invalidateUserPermissionCache("alice");
    const path = `/rbac/host/1/access/${access("bob")!.id}`;
    expect(
      (await server.call("alice", "PATCH", path, { permissionLevel: "manage" }))
        .status,
    ).toBe(403);
    expect(access("bob")!.permission_level).toBe("view");
    // Taking a share away only makes access smaller.
    expect((await server.call("alice", "DELETE", path)).status).toBe(200);
  });

  it("tell the windows of who they are for", async () => {
    sqlite.exec(
      "INSERT INTO user_roles (user_id, role_id) VALUES ('bob', 71), ('carol', 71)",
    );
    const told = vi.spyOn(userEvents, "publishAll");
    const names = () => {
      const heard = told.mock.calls.map(([user, event]) => `${user} ${event}`);
      told.mockClear();
      return heard.sort();
    };
    await share("owner", "alice", "view");
    expect(names()).toEqual(["alice hosts-changed"]);
    const path = `/rbac/host/1/access/${access("alice")!.id}`;
    await server.call("owner", "PATCH", path, { permissionLevel: "edit" });
    expect(names()).toEqual(["alice hosts-changed"]);
    await server.call("owner", "DELETE", path);
    expect(names()).toEqual(["alice hosts-changed"]);
    await server.call("owner", "POST", "/rbac/host/1/share", {
      targets: [{ type: "role", id: 71 }],
      permissionLevel: "view",
    });
    expect(names()).toEqual(["bob hosts-changed", "carol hosts-changed"]);
    told.mockRestore();
  });

  it("refuse someone below manage", async () => {
    await share("owner", "alice", "edit");
    expect((await share("alice", "bob", "connect")).status).toBe(403);
    expect(access("bob")).toBeUndefined();
  });

  it("end the shares that were passed on, and what is open on them", async () => {
    await share("owner", "alice", "manage");
    await share("alice", "bob", "view");
    const closed = new Set<string>();
    const stops = USERS.map((user) =>
      trackConnection(1, () => void closed.add(user), user),
    );
    await endLostAccess();
    // Carol never had access. The rest stay.
    expect([...closed]).toEqual(["carol"]);
    await server.call(
      "owner",
      "DELETE",
      `/rbac/host/1/access/${access("alice")!.id}`,
    );
    await vi.waitFor(() =>
      expect([...closed].sort()).toEqual(["alice", "bob", "carol"]),
    );
    stops.forEach((stop) => stop());
  });

  it("through a role end open sessions when someone leaves it", async () => {
    sqlite.exec(`
      UPDATE users SET is_admin = 1 WHERE id = 'carol';
      INSERT INTO user_roles (user_id, role_id) VALUES ('bob', 71);
    `);
    PermissionManager.getInstance().invalidateUserPermissionCache("carol");
    await server.call("owner", "POST", "/rbac/host/1/share", {
      targets: [{ type: "role", id: 71 }],
      permissionLevel: "view",
    });
    const closed = vi.fn();
    const stop = trackConnection(1, closed, "bob");
    await endLostAccess();
    expect(closed).not.toHaveBeenCalled();
    expect(
      (await server.call("carol", "DELETE", "/rbac/users/bob/roles/71")).status,
    ).toBe(200);
    await vi.waitFor(() => expect(closed).toHaveBeenCalled());
    stop();
  });
});

describe("folder and credential shares", () => {
  it("are logged when made and taken away", async () => {
    expect(
      (
        await server.call("owner", "POST", "/rbac/folder/share", {
          folder: "Prod",
          targets: [{ type: "user", id: "alice" }],
          permissionLevel: "view",
        })
      ).status,
    ).toBe(200);
    const rule = sqlite.prepare("SELECT id FROM folder_access").pluck().get();
    expect(
      (
        await server.call(
          "owner",
          "DELETE",
          `/rbac/folder/access/${rule}?fromHosts=true`,
        )
      ).status,
    ).toBe(200);
    expect(access("alice")).toBeUndefined();

    expect(
      (
        await server.call("owner", "POST", "/rbac/credential/1/share", {
          targets: [{ type: "user", id: "alice" }],
          permissionLevel: "use",
        })
      ).status,
    ).toBe(200);
    const grant = sqlite
      .prepare("SELECT id FROM credential_access")
      .pluck()
      .get();
    expect(
      (
        await server.call(
          "owner",
          "DELETE",
          `/rbac/credential/1/access/${grant}`,
        )
      ).status,
    ).toBe(200);
    expect(logged().map((e) => e.action)).toEqual([
      "folder_share",
      "folder_unshare",
      "credential_share",
      "credential_unshare",
    ]);
  });
});

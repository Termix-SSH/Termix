/** Someone with a delegated admin right never reaches past what they hold. */
import type Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addUsers, openRealDatabase } from "../fixtures/real-database.js";
import { serveRoutes } from "../fixtures/real-routes.js";

vi.mock("../../auth/auth-manager.js", async () =>
  (await import("../fixtures/real-routes.js")).signedInAs(),
);
const { default: rbacRouter } = await import("../../rbac/routes/rbac.js");
const { accountsAbove, canManageAccount, SESSIONS_MANAGE } =
  await import("../../auth/user-admin-access.js");

let sqlite: Database.Database;
let closeDatabase: () => Promise<void>;
let server: Awaited<ReturnType<typeof serveRoutes>>;

const ROLES: Record<string, string[]> = {
  helpdesk: ["admin.users.view", "admin.users.manage", "hosts.view"],
  "role-manager": ["admin.roles.manage", "hosts.view"],
  "plugin-admin": ["admin.plugins.manage"],
  all: ["*"],
  ops: ["hosts.view"],
  sharer: ["hosts.share"],
};
const roleId = (name: string) =>
  sqlite.prepare("SELECT id FROM roles WHERE name = ?").pluck().get(name);

beforeAll(async () => {
  ({ sqlite, close: closeDatabase } = await openRealDatabase());
  addUsers(sqlite, "root", "plain", "boss", "wide", "helper", "manager", "off");
  sqlite.exec("UPDATE users SET is_admin = 1 WHERE id = 'root'");
  sqlite.exec("UPDATE users SET disabled_at = '2026-01-01' WHERE id = 'off'");
  for (const [name, permissions] of Object.entries(ROLES)) {
    sqlite
      .prepare(
        "INSERT INTO roles (name, display_name, is_system, permissions) VALUES (?, ?, 0, ?)",
      )
      .run(name, name, JSON.stringify(permissions));
  }
  const give = sqlite.prepare(
    "INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)",
  );
  give.run("boss", roleId("plugin-admin"));
  give.run("off", roleId("plugin-admin"));
  give.run("wide", roleId("all"));
  give.run("plain", roleId("sharer"));
  give.run("helper", roleId("helpdesk"));
  give.run("manager", roleId("role-manager"));
  server = await serveRoutes({ "/rbac": rbacRouter });
});
afterAll(async () => {
  await server.close();
  await closeDatabase();
});

const manage = (actor: string, id: string) =>
  canManageAccount(actor, { id, isAdmin: id === "root" });

describe("GHSA-7w3q-7p4h-hxf5 accounts above a delegated admin", () => {
  it("are out of reach", async () => {
    expect(await manage("helper", "plain")).toBe(true);
    for (const above of ["root", "boss", "wide", "off", "manager"]) {
      expect([above, await manage("helper", above)]).toEqual([above, false]);
    }
    expect(
      await canManageAccount(
        "helper",
        { id: "plain", isAdmin: false },
        SESSIONS_MANAGE,
      ),
    ).toBe(false);
  });

  it("are nobody for a full admin", async () => {
    for (const id of ["root", "boss", "wide"])
      expect(await manage("root", id)).toBe(true);
  });

  it("are found for a whole list at once", async () => {
    const all = ["root", "boss", "wide", "plain", "off", "helper", "manager"];
    const list = all.map((id) => ({ id, isAdmin: id === "root" }));
    expect([...(await accountsAbove("helper", list))].sort()).toEqual([
      "boss",
      "manager",
      "off",
      "root",
      "wide",
    ]);
  });
});

describe("GHSA-7w3q-7p4h-hxf5 a delegated role manager", () => {
  const assign = (user: string, role: string) =>
    server.call("manager", "POST", `/rbac/users/${user}/roles`, {
      roleId: roleId(role),
    });

  it("gives a role they hold themselves to someone below them", async () => {
    expect((await assign("plain", "ops")).status).toBe(200);
    expect(
      (
        await server.call(
          "manager",
          "DELETE",
          `/rbac/users/plain/roles/${roleId("ops")}`,
        )
      ).status,
    ).toBe(200);
  });

  it("can't give a role to themselves", async () => {
    const { status, body } = await assign("manager", "ops");
    expect([status, body.code]).toEqual([403, "OWN_ACCOUNT"]);
  });

  it("can't touch the roles of an account above them", async () => {
    expect((await assign("boss", "ops")).body.code).toBe("ACCOUNT_ABOVE");
    const removed = await server.call(
      "manager",
      "DELETE",
      `/rbac/users/boss/roles/${roleId("plugin-admin")}`,
    );
    expect(removed.body.code).toBe("ACCOUNT_ABOVE");
  });

  it("can't change or delete a role with rights they lack", async () => {
    const path = `/rbac/roles/${roleId("plugin-admin")}`;
    const emptied = await server.call("manager", "PUT", path, {
      permissions: [],
    });
    expect([emptied.status, emptied.body.code]).toEqual([
      403,
      "PERMISSION_NOT_HELD",
    ]);
    expect((await server.call("manager", "DELETE", path)).status).toBe(403);
    expect(
      (await server.call("manager", "PUT", path, { displayName: "Plugins" }))
        .status,
    ).toBe(200);
  });

  it("is told about an account that does not exist", async () => {
    expect(
      (
        await server.call(
          "manager",
          "DELETE",
          `/rbac/users/nobody/roles/${roleId("ops")}`,
        )
      ).status,
    ).toBe(404);
  });

  it("does not hold back a full admin", async () => {
    const { status } = await server.call(
      "root",
      "POST",
      "/rbac/users/root/roles",
      { roleId: roleId("ops") },
    );
    expect(status).toBe(200);
  });
});

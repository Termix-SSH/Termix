import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ALICE,
  openWorld,
  TEST_USER,
  type World,
} from "../trash/trash-world.js";
import { countQueries } from "../fixtures/count-queries.js";

const USERS = 500;
const ROLES = 50;
const HOSTS = 1000;

let world: World;
let roleIds: number[];

/** Everyone in every role, and every host shared with one of them. */
function fill(): void {
  const user = world.sqlite.prepare(
    "INSERT INTO users (id, username, password_hash) VALUES (?, ?, 'x')",
  );
  const role = world.sqlite.prepare(
    "INSERT INTO roles (name, display_name, is_system, permissions) VALUES (?, ?, 0, ?)",
  );
  const member = world.sqlite.prepare(
    "INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)",
  );
  const host = world.sqlite.prepare(
    "INSERT INTO ssh_data (user_id, name, ip, port, username, auth_type) VALUES (?, ?, '10.0.0.1', 22, 'root', 'password')",
  );
  const share = world.sqlite.prepare(
    "INSERT INTO host_access (host_id, role_id, granted_by, permission_level) VALUES (?, ?, ?, 'view')",
  );
  world.sqlite.transaction(() => {
    roleIds = Array.from({ length: ROLES }, (_, i) =>
      Number(
        role.run(
          `role-${i}`,
          `Role ${i}`,
          JSON.stringify(i === 0 ? ["admin.users.view"] : ["hosts.view"]),
        ).lastInsertRowid,
      ),
    );
    for (const id of [
      ALICE,
      ...Array.from({ length: USERS }, (_, i) => `user-${i}`),
    ]) {
      if (id !== ALICE) user.run(id, id);
      for (const roleId of roleIds) member.run(id, roleId);
    }
    for (let i = 0; i < HOSTS; i++)
      share.run(
        host.run(TEST_USER, `box-${i}`).lastInsertRowid,
        roleIds[i % ROLES],
        TEST_USER,
      );
  })();
}

beforeAll(async () => {
  world = await openWorld();
  fill();
}, 60_000);

afterAll(() => world?.close());

describe(`${USERS} accounts in ${ROLES} roles`, () => {
  it("lists what someone's roles give them", async () => {
    const { listHostsForUser } = await import("../../hosts/host-reads.js");
    const { result, queries } = await countQueries(world.sqlite, () =>
      listHostsForUser(ALICE),
    );
    expect(result.length).toBeGreaterThanOrEqual(HOSTS);
    expect(queries).toBeLessThan(25);
  });

  it("checks many hosts at once", async () => {
    const { PermissionManager } =
      await import("../../rbac/permission-manager.js");
    const permissions = PermissionManager.getInstance();
    const ids = world
      .rows("SELECT id FROM ssh_data WHERE name LIKE 'box-%'")
      .map((row) => Number(row.id));
    const { result, queries } = await countQueries(world.sqlite, () =>
      permissions.filterAccessibleHostIds(ALICE, ids, "view"),
    );
    expect([...result]).toHaveLength(HOSTS);
    expect(queries).toBeLessThan(10);
  });

  it("finds the accounts above someone", async () => {
    const { accountsAbove } = await import("../../auth/user-admin-access.js");
    const { UserKeyManager } = await import("../../crypto/user-keys.js");
    const { createCurrentUserRepository } =
      await import("../../database/repositories/factory.js");
    const { result, queries } = await countQueries(world.sqlite, async () => {
      const all = await createCurrentUserRepository().listAll();
      await UserKeyManager.getInstance().usersWithDEK(all.map(({ id }) => id));
      return accountsAbove(ALICE, all);
    });
    expect(result.has(TEST_USER)).toBe(true);
    expect(queries).toBeLessThan(10);
  });
});

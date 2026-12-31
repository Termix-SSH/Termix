import { createCurrentRoleRepository } from "../database/repositories/factory.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { parseRolePermissions } from "../rbac/role-grants.js";

const USERS_VIEW = "admin.users.view";
export const USERS_MANAGE = "admin.users.manage";
export const SESSIONS_MANAGE = "admin.sessions.manage";
export const ROLES_MANAGE = "admin.roles.manage";
export const AUDIT_VIEW = "admin.audit.view";

/** Whether the caller may see account details in the admin user list. */
export function canViewUsers(actorId: string | undefined): Promise<boolean> {
  if (!actorId) return Promise.resolve(false);
  return PermissionManager.getInstance().hasPermission(actorId, USERS_VIEW);
}

/** Whether the caller holds a permission (admins hold every one). */
export function actorHas(
  actorId: string | undefined,
  permission: string,
): Promise<boolean> {
  if (!actorId) return Promise.resolve(false);
  return PermissionManager.getInstance().hasPermission(actorId, permission);
}

interface Account {
  id: string;
  isAdmin: boolean;
}

/** Rights over the server. Rights to use a feature lift nobody above others. */
const isAdminRight = (permission: string) =>
  permission === "*" || permission.startsWith("admin.");

/**
 * Which of these accounts are above the caller: admins, and people whose roles
 * give them admin rights the caller lacks. An account that is turned off counts
 * with the roles it still has.
 */
export async function accountsAbove(
  actorId: string,
  targets: Account[],
): Promise<Set<string>> {
  const permissions = PermissionManager.getInstance();
  if (await permissions.isAdmin(actorId)) return new Set();

  const roles = createCurrentRoleRepository();
  const [only] = targets;
  const records =
    targets.length === 1
      ? (await roles.listUserRolePermissions(only.id)).map((record) => ({
          ...record,
          userId: only.id,
        }))
      : await roles.listAllUserRolePermissions();

  const lacks = new Map<string, boolean>();
  const above = new Set(targets.filter((t) => t.isAdmin).map((t) => t.id));
  for (const { userId, permissions: raw } of records) {
    for (const right of parseRolePermissions(raw).filter(isAdminRight)) {
      if (!lacks.has(right))
        lacks.set(right, !(await permissions.hasPermission(actorId, right)));
      if (lacks.get(right)) above.add(userId);
    }
  }
  return above;
}

/**
 * Whether the caller may change this account. Admins may change anyone.
 * Someone holding only a delegated permission never touches an account above
 * them, so a helpdesk role can't reset an admin's password and take over.
 */
export async function canManageAccount(
  actorId: string | undefined,
  target: Account,
  permission: string = USERS_MANAGE,
): Promise<boolean> {
  if (!actorId || !(await actorHas(actorId, permission))) return false;
  return !(await accountsAbove(actorId, [target])).has(target.id);
}

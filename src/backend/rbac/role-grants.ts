// Rules and side effects of giving or taking away a role.
import type { Request } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../audit/audit-logger.js";
import {
  createCurrentRoleRepository,
  createCurrentSharedCredentialSecretsRepository,
  createCurrentSharedHostSecretsRepository,
} from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { PermissionManager } from "./permission-manager.js";
import { pruneGrantsBy } from "./share-access.js";

const permissionManager = PermissionManager.getInstance();

/**
 * Whether the caller may hand out these permissions through a role. Admins may
 * grant anything; anyone else only what they already hold, so managing roles
 * never lifts someone above their own rights.
 */
export async function canGrantPermissions(
  actorId: string,
  permissions: string[],
): Promise<boolean> {
  if (await permissionManager.isAdmin(actorId)) return true;
  for (const permission of permissions) {
    if (!(await permissionManager.hasPermission(actorId, permission))) {
      return false;
    }
  }
  return true;
}

export function parseRolePermissions(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** One audit line per role change, so admins hear about them. */
export async function auditRoleChange(
  req: Request,
  action: string,
  roleId: number,
  roleName: string,
  details: Record<string, unknown> = {},
): Promise<void> {
  const userId = (req as AuthenticatedRequest).userId;
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action,
    resourceType: "role",
    resourceId: String(roleId),
    resourceName: roleName,
    details: JSON.stringify(details),
    ipAddress,
    userAgent,
    success: true,
  }).catch(() => undefined);
}

/** Copies of everything already shared with the role, for its new member. */
export async function snapshotForNewRoleMember(
  roleId: number,
  targetUserId: string,
): Promise<void> {
  try {
    const { SharedHostSecretsManager } =
      await import("./shared-host-secrets-manager.js");
    await SharedHostSecretsManager.getInstance().snapshotForRoleMember(
      roleId,
      targetUserId,
    );
    const { SharedCredentialSecretsManager } =
      await import("./shared-credential-secrets-manager.js");
    await SharedCredentialSecretsManager.getInstance().snapshotForRoleMember(
      roleId,
      targetUserId,
    );
  } catch (error) {
    databaseLogger.error(
      "Failed to snapshot shared host secrets for new role member",
      error,
      { operation: "assign_role_snapshot_secrets", targetUserId, roleId },
    );
  }
}

/** Takes a role away, with the copies and the passed on shares it gave. */
export async function takeRoleFromUser(
  roleId: number,
  targetUserId: string,
): Promise<void> {
  await createCurrentRoleRepository().removeRoleFromUser(targetUserId, roleId);
  try {
    await createCurrentSharedHostSecretsRepository().deleteForRoleMember(
      roleId,
      targetUserId,
    );
    await createCurrentSharedCredentialSecretsRepository().deleteForRoleMember(
      roleId,
      targetUserId,
    );
  } catch (cleanupError) {
    databaseLogger.warn(
      "Failed to clean shared host secrets after role removal",
      {
        operation: "remove_role_secret_cleanup",
        targetUserId,
        roleId,
        error: getErrorMessage(cleanupError),
      },
    );
  }
  await pruneGrantsBy([targetUserId]);
}

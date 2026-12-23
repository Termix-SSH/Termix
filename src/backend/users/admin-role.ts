import { authLogger } from "../logging/logger.js";
import { DatabaseSaveTrigger } from "../database/database-save-trigger.js";
import { getAuditUsername, logAudit } from "../audit/audit-logger.js";
import { registerHoldKind } from "../auth/admin-holds.js";
import { afterAdminStatusChange } from "../auth/admin-status.js";
import {
  createCurrentRoleRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";

/** Makes a user an admin, now or once a held change's wait is over. */
export async function promoteToAdmin(
  actorId: string,
  targetUserId: string,
  meta: { ipAddress?: string; userAgent?: string } = {},
  afterWait = false,
): Promise<void> {
  const userRepository = createCurrentUserRepository();
  const targetUser = await userRepository.findById(targetUserId);
  if (!targetUser) throw new Error("User not found");
  if (targetUser.isAdmin) return;

  await userRepository.update(targetUser.id, { isAdmin: true });

  try {
    await createCurrentRoleRepository().switchUserRoleName({
      userId: targetUser.id,
      addRoleName: "admin",
      removeRoleName: "user",
      grantedBy: actorId,
    });
  } catch (roleError) {
    authLogger.error("Failed to sync admin role on make-admin", roleError, {
      operation: "make_admin_role_sync",
      userId: targetUser.id,
    });
  }

  await afterAdminStatusChange(targetUser.id, true);

  try {
    await DatabaseSaveTrigger.forceSave("make_admin_explicit_save");
  } catch (saveError) {
    authLogger.error("Failed to persist admin promotion to disk", saveError, {
      operation: "make_admin_save_failed",
      userId: targetUser.id,
      username: targetUser.username,
    });
  }

  authLogger.info("Admin privileges granted", {
    operation: "admin_grant",
    adminId: actorId,
    targetUserId: targetUser.id,
    targetUsername: targetUser.username,
  });

  await logAudit({
    userId: actorId,
    username: await getAuditUsername(actorId),
    action: "make_admin",
    resourceType: "user",
    resourceId: targetUser.id,
    resourceName: targetUser.username,
    ...(afterWait ? { details: JSON.stringify({ afterWait: true }) } : {}),
    ...meta,
    success: true,
  });
}

registerHoldKind("make_admin", {
  apply: (payload, requesterId) =>
    promoteToAdmin(requesterId, String(payload.userId), {}, true),
});

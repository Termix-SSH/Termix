import type { Request } from "express";
import { authLogger } from "../logging/logger.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import { isActiveAdmin } from "../rbac/permission-manager.js";
import {
  actorHas,
  canManageAccount,
  USERS_MANAGE,
} from "../auth/user-admin-access.js";
import { createCurrentUserRepository } from "../database/repositories/factory.js";
import { AccountError, takeAdminAway } from "../auth/account-lifecycle.js";
import { deleteUserAndRelatedData } from "./delete-user-data.js";
import { isNonEmptyString } from "../utils/values.js";

/** Deletes another account, handing its hosts to a successor. */
export async function deleteUserAsAdmin(
  req: Request,
  userId: string,
  username: string,
): Promise<{ status: number; body: Record<string, string> }> {
  const userRepository = createCurrentUserRepository();
  const adminUser = await userRepository.findById(userId);
  if (!adminUser || !(await actorHas(userId, USERS_MANAGE))) {
    return { status: 403, body: { error: "Not authorized" } };
  }

  if (adminUser.username === username) {
    return { status: 400, body: { error: "Cannot delete your own account" } };
  }

  const targetUser = await userRepository.findByUsername(username);
  if (!targetUser) {
    return { status: 404, body: { error: "User not found" } };
  }
  if (!(await canManageAccount(userId, targetUser))) {
    return { status: 403, body: { error: "Not authorized" } };
  }

  const targetUserId = targetUser.id;

  // Inherit rather than drop: the deleting admin takes over the hosts and
  // credentials unless another successor is named; "none" discards them.
  const { successorUserId: requestedSuccessor } = req.body ?? {};
  // Someone with a delegated role must not inherit, and so decrypt, the
  // account's hosts and credentials.
  const actorIsAdmin = isActiveAdmin(adminUser);
  if (!actorIsAdmin && requestedSuccessor === undefined) {
    return {
      status: 400,
      body: {
        error: "Choose who gets this user's hosts and credentials",
        code: "SUCCESSOR_REQUIRED",
      },
    };
  }
  if (!actorIsAdmin && requestedSuccessor === userId) {
    return { status: 400, body: { error: "Invalid successor user" } };
  }
  let successorUserId: string | undefined = userId;
  if (requestedSuccessor === "none") {
    successorUserId = undefined;
  } else if (isNonEmptyString(requestedSuccessor)) {
    const successor = await userRepository.findById(requestedSuccessor);
    if (!successor || successor.id === targetUserId) {
      return { status: 400, body: { error: "Invalid successor user" } };
    }
    successorUserId = successor.id;
  }

  try {
    await takeAdminAway(targetUserId, "Cannot delete the last admin user", () =>
      deleteUserAndRelatedData(targetUserId, { successorUserId }),
    );
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    return { status: 403, body: { error: error.message } };
  }

  authLogger.warn("User account deleted by admin", {
    operation: "admin_delete_user",
    adminId: userId,
    targetUserId,
    targetUsername: username,
  });

  const { ipAddress: deleteIp, userAgent: deleteUa } = getRequestMeta(req);
  await logAudit({
    userId,
    username: adminUser.username ?? userId,
    action: "delete_user",
    resourceType: "user",
    resourceId: targetUserId,
    resourceName: username,
    ipAddress: deleteIp,
    userAgent: deleteUa,
    success: true,
  });

  return {
    status: 200,
    body: { message: `User ${username} deleted successfully` },
  };
}

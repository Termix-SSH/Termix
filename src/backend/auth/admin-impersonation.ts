/** An admin acting on another user's data with X-Admin-Target-User. */
import { adminHostBypassEnabled } from "./user-access-settings.js";
import { DataCrypto } from "../crypto/data-crypto.js";
import { databaseLogger } from "../logging/logger.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import type { Response } from "express";
import { createCurrentUserRepository } from "../database/repositories/factory.js";
import {
  type AuthenticatedRequest,
  ADMIN_TARGET_USER_HEADER,
} from "./auth-request.js";

// Core data-plane routes an admin may hit on behalf of another user.
// Everything else (TOTP, sessions, ...) rejects the header, and so does every
// plugin route unless its manifest sets contributes.http.adminImpersonation.
const IMPERSONATION_PATH_ALLOWLIST = [/^\/host\/db\//, /^\/credentials(\/|$)/];

const PLUGIN_API_PATH = /^\/plugin-api\/([a-z][a-z0-9-]*)(\/|$)/;

let pluginAllowsImpersonation: (pluginId: string) => boolean = () => false;

/** Set by the plugin runtime: whether a running plugin opted in. */
export function setPluginImpersonationCheck(
  check: (pluginId: string) => boolean,
): void {
  pluginAllowsImpersonation = check;
}

/** Whether an admin may send X-Admin-Target-User to this path. */
export function allowsAdminImpersonation(path: string): boolean {
  if (IMPERSONATION_PATH_ALLOWLIST.some((pattern) => pattern.test(path))) {
    return true;
  }
  const plugin = PLUGIN_API_PATH.exec(path);
  return !!plugin && pluginAllowsImpersonation(plugin[1]);
}

/**
 * Handle the X-Admin-Target-User header: admins may act on another user's
 * data for an allowlisted set of data-plane routes. On success req.userId
 * becomes the target user and actingAdminUserId records the real caller.
 * Returns true when a response was already sent (request must stop).
 */
export async function applyAdminImpersonation(
  req: AuthenticatedRequest,
  res: Response,
  adminUserId: string,
): Promise<boolean> {
  const rawHeader = req.headers[ADMIN_TARGET_USER_HEADER];
  const targetUserId = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

  if (!targetUserId || targetUserId === adminUserId) {
    return false;
  }

  const userRepository = createCurrentUserRepository();
  const admin = await userRepository.findById(adminUserId);
  if (!admin?.isAdmin || admin.disabledAt) {
    databaseLogger.warn("Impersonation attempt by non-admin", {
      operation: "admin_impersonation_denied",
      userId: adminUserId,
      targetUserId,
      path: req.originalUrl,
    });
    res.status(403).json({
      error: "Admin access required",
      code: "IMPERSONATION_DENIED",
    });
    return true;
  }

  if (!adminHostBypassEnabled()) {
    res.status(403).json({
      error: "Admins can't open other users' data on this server",
      code: "ADMIN_REACH_OFF",
    });
    return true;
  }

  const path = (req.originalUrl || req.url || "").split("?")[0];
  if (!allowsAdminImpersonation(path)) {
    res.status(403).json({
      error: "Impersonation is not allowed for this route",
      code: "IMPERSONATION_NOT_ALLOWED",
    });
    return true;
  }

  const target = await userRepository.findById(targetUserId);
  if (!target) {
    res.status(404).json({
      error: "Target user not found",
      code: "TARGET_USER_NOT_FOUND",
    });
    return true;
  }

  if (!DataCrypto.canUserAccessData(targetUserId)) {
    res.status(423).json({
      error: "Target user's data stays locked until their next login",
      code: "TARGET_DATA_LOCKED",
    });
    return true;
  }

  req.userId = targetUserId;
  req.actingAdminUserId = adminUserId;

  const { ipAddress, userAgent } = getRequestMeta(req);
  void logAudit({
    userId: adminUserId,
    username: admin.username,
    action: "admin_impersonated_request",
    resourceType: "user",
    resourceId: targetUserId,
    resourceName: target.username,
    details: JSON.stringify({ method: req.method, path }),
    ipAddress,
    userAgent,
    success: true,
  });

  return false;
}

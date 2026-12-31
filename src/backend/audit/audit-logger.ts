import type { Request } from "express";
import { emitAuditEntry, type AuditLogParams } from "./audit-hooks.js";
import {
  createCurrentAuditLogRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { getClientIp } from "../http/request-origin.js";
import { takePluginAuditLine } from "./plugin-audit-limit.js";

/**
 * Resolves the display name to store alongside the entry. It is denormalised on
 * purpose: the record has to stay readable after the account is gone.
 */
export async function getAuditUsername(userId: string): Promise<string> {
  try {
    const actor = await createCurrentUserRepository().findById(userId);
    return actor?.username ?? userId;
  } catch {
    return userId;
  }
}

// Plugin routine calls (a headless viewer's heartbeat through ctx.asUser and a
// service) repeat identically every few seconds; written each time they push
// real security entries out of the capped log. Only successful plugin_as_user
// and plugin_service_* lines are coalesced; failures and everything else are
// always written.
const ROUTINE_COALESCE_MS = 10 * 60 * 1000;
const ROUTINE_COALESCE_MAX_KEYS = 5000;
const routineLastWritten = new Map<string, number>();

function isCoalescedRoutine(params: AuditLogParams): boolean {
  if (
    !params.success ||
    !params.username.startsWith("plugin:") ||
    !(
      params.action === "plugin_as_user" ||
      params.action.startsWith("plugin_service_")
    )
  ) {
    return false;
  }
  const key = JSON.stringify([
    params.userId,
    params.username,
    params.action,
    params.resourceType,
    params.resourceId,
    params.details,
  ]);
  const now = Date.now();
  const last = routineLastWritten.get(key);
  if (last !== undefined && now - last < ROUTINE_COALESCE_MS) return true;
  if (routineLastWritten.size >= ROUTINE_COALESCE_MAX_KEYS) {
    for (const [k, at] of routineLastWritten) {
      if (now - at >= ROUTINE_COALESCE_MS) routineLastWritten.delete(k);
    }
  }
  routineLastWritten.set(key, now);
  return false;
}

/** The line to store, or null when the plugin behind it used up its share. */
function withinPluginShare(
  params: AuditLogParams,
  pluginId: string | undefined,
): AuditLogParams | null {
  if (!pluginId) return params;
  const verdict = takePluginAuditLine(pluginId, params.action, params.success);
  if (verdict === "write") return params;
  if (verdict === "skip") return null;
  return {
    userId: null,
    username: `plugin:${pluginId}`,
    action: "plugin_audit_limited",
    resourceType: "plugin",
    resourceId: pluginId,
    details: "wrote too many audit lines, so some are left out for a while",
    success: false,
  };
}

function pluginBehind(params: AuditLogParams): string | undefined {
  return params.username.startsWith("plugin:")
    ? params.username.slice("plugin:".length)
    : undefined;
}

/**
 * Stores one audit line. `pluginId` names the plugin when the line itself is
 * under a user's name.
 */
export async function logAudit(
  line: AuditLogParams,
  pluginId: string | undefined = pluginBehind(line),
): Promise<void> {
  if (isCoalescedRoutine(line)) return;
  const params = withinPluginShare(line, pluginId);
  if (!params) return;

  // Hooks (plugins copying the log elsewhere) never delay or fail the
  // audited operation. They run after the insert so they get the line's hash.
  let stored: { id: number; hash: string; prevHash: string } | undefined;
  try {
    stored = await createCurrentAuditLogRepository().create({
      userId: params.userId,
      username: params.username,
      action: params.action,
      resourceType: params.resourceType,
      resourceId: params.resourceId ?? null,
      resourceName: params.resourceName ?? null,
      details: params.details ?? null,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      success: params.success,
      errorMessage: params.errorMessage ?? null,
    });
  } catch {
    // audit logging must never throw and break the caller
  }
  emitAuditEntry(params, stored);
}

export function getRequestMeta(req: Request): {
  ipAddress: string;
  userAgent: string;
} {
  const userAgent = (req.headers["user-agent"] as string) || "";
  return { ipAddress: getClientIp(req), userAgent };
}

/** One line for a sign-in or security switch an admin flipped. */
export async function auditSettingChange(
  req: Request,
  key: string,
  value: boolean | number | string,
): Promise<void> {
  const userId = (req as Request & { userId?: string }).userId ?? null;
  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId,
    username: userId ? await getAuditUsername(userId) : "unknown",
    action: "update_auth_setting",
    resourceType: "setting",
    resourceId: key,
    resourceName: key,
    details: JSON.stringify({ value }),
    ipAddress,
    userAgent,
    success: true,
  });
}

// Helpers every plugin route file shares.

import type { AuthenticatedRequest } from "../../../../types/index.js";
import { type Request, type Response } from "express";
import { databaseLogger } from "../../../utils/logger.js";
import { AuthManager } from "../../../utils/auth-manager.js";
import { PermissionManager } from "../../../utils/permission-manager.js";
import {
  createCurrentPluginPermissionGrantRepository,
  createCurrentPluginRepository,
} from "../../repositories/factory.js";
import { invalidatePluginPermissionCache } from "../../../plugins/permissions.js";
import { isLinkedDesktop, PluginManageError } from "../../../plugins/manage.js";
import { RegistryError } from "../../../plugins/registries.js";
import { registerHoldKind } from "../../../auth/admin-holds.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../../utils/audit-logger.js";

/** A settings body is a flat object; an array or null is a client bug. */
export function isPlainBody(body: unknown): body is Record<string, unknown> {
  return typeof body === "object" && body !== null && !Array.isArray(body);
}

export const authManager = AuthManager.getInstance();
export const authenticateJWT = authManager.createAuthMiddleware();
export const permissionManager = PermissionManager.getInstance();
export const requireManagePlugins = permissionManager.requirePermission(
  "admin.plugins.manage",
);

export async function isManagedByLinkedServer(
  pluginId: string,
): Promise<boolean> {
  if (!(await isLinkedDesktop())) return false;
  const { isServerManaged } = await import("../../../sync/client/plugins.js");
  return isServerManaged(pluginId);
}

export const SIGN_IN_CAPABILITIES = ["auth:provide", "auth:policy"];

export function declaredCapabilities(manifestJson: string): string[] {
  try {
    const manifest = JSON.parse(manifestJson) as { capabilities?: unknown };
    return Array.isArray(manifest?.capabilities)
      ? (manifest.capabilities as unknown[]).filter(
          (item): item is string => typeof item === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function pluginName(manifestJson: string, fallback: string): string {
  try {
    const name = (JSON.parse(manifestJson) as { name?: unknown }).name;
    return typeof name === "string" && name ? name : fallback;
  } catch {
    return fallback;
  }
}

/** Audit line for a change a held request applied after its wait. */
export async function auditAppliedPluginChange(
  userId: string,
  action: string,
  pluginId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action,
    resourceType: "plugin",
    resourceId: pluginId,
    resourceName: pluginId,
    details: JSON.stringify({ ...details, afterWait: true }),
    success: true,
  }).catch(() => undefined);
}

for (const enabled of [true, false]) {
  registerHoldKind(enabled ? "plugin_enable" : "plugin_disable", {
    apply: async (payload, requesterId) => {
      const pluginId = String(payload.pluginId);
      const { setPluginState } = await import("../../../plugins/manage.js");
      const result = await setPluginState(pluginId, enabled);
      await auditAppliedPluginChange(
        requesterId,
        enabled ? "enable_plugin" : "disable_plugin",
        pluginId,
        { enable: result.enable, disable: result.disable },
      );
    },
  });
}

registerHoldKind("plugin_grant", {
  apply: async (payload, requesterId) => {
    const pluginId = String(payload.pluginId);
    const record = await createCurrentPluginRepository().findById(pluginId);
    if (!record) throw new Error("The plugin is no longer installed");
    const declared = declaredCapabilities(record.manifestJson);
    const wanted = Array.isArray(payload.capabilities)
      ? (payload.capabilities as unknown[]).map(String)
      : [];
    const grantRepository = createCurrentPluginPermissionGrantRepository();
    for (const capability of wanted) {
      if (!declared.includes(capability)) continue;
      if (await grantRepository.findGrant(pluginId, capability)) continue;
      await grantRepository.grant({
        pluginId,
        capability,
        grantedBy: requesterId,
      });
      await auditAppliedPluginChange(
        requesterId,
        "grant_plugin_capability",
        pluginId,
        { capability },
      );
    }
    invalidatePluginPermissionCache(pluginId);
    // Restart it so anything it set up at start sees the new access.
    if (record.state === "enabled") {
      const { deactivatePlugin, activatePlugin } =
        await import("../../../plugins/index.js");
      await deactivatePlugin(pluginId).catch(() => undefined);
      await activatePlugin(pluginId);
    }
  },
});

export async function auditPluginAction(
  req: Request,
  action: string,
  pluginId: string,
  details: Record<string, unknown> = {},
  resourceType = "plugin",
): Promise<void> {
  const userId = (req as AuthenticatedRequest).userId as string;
  const { ipAddress, userAgent } = getRequestMeta(req);
  try {
    await logAudit({
      userId,
      username: await getAuditUsername(userId),
      action,
      resourceType,
      resourceId: pluginId,
      resourceName: pluginId,
      details: JSON.stringify(details),
      ipAddress,
      userAgent,
      success: true,
    });
  } catch {
    // An audit failure must not undo a change that already happened.
  }
}

export function sendManageError(
  res: Response,
  error: unknown,
  fallback: string,
  operation: string,
): void {
  if (error instanceof PluginManageError || error instanceof RegistryError) {
    res.status(error.status).json({
      error: error.message,
      code: error.code,
      ...(error.details ?? {}),
    });
    return;
  }
  databaseLogger.error(
    fallback,
    error instanceof Error ? error : new Error(String(error)),
    { operation },
  );
  res.status(500).json({ error: fallback });
}

export async function refuseOnLinkedDesktop(res: Response): Promise<boolean> {
  const { isLinkedDesktop } = await import("../../../plugins/manage.js");
  if (!(await isLinkedDesktop())) return false;
  res.status(409).json({
    error: "Plugins on a linked desktop are managed by the server",
    code: "MANAGED_BY_SERVER",
  });
  return true;
}

export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** The consented capability list, or null when the body is malformed. */
export function readCapabilities(body: unknown): string[] | undefined | null {
  const value = (body as { capabilities?: unknown } | undefined)?.capabilities;
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > 200 ||
    !value.every((c) => typeof c === "string" && c.length <= 128)
  ) {
    return null;
  }
  return value as string[];
}

export function readVersion(body: unknown): string | undefined | null {
  const version = (body as { version?: unknown } | undefined)?.version;
  if (version === undefined || version === null || version === "") {
    return undefined;
  }
  return typeof version === "string" && version.length <= 64 ? version : null;
}

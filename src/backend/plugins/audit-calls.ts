/**
 * Audit rows for what a plugin or a built-in feature did. Attribution comes
 * from the runtime (the actor and the owner's own manifest), never from the
 * caller, and a failing audit write never breaks the work it describes.
 */

import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import { getActor } from "./actor.js";

/** Records one call: an action suffix like "ssh_connect" and its shape. */
export type AuditCall = (
  action: string,
  details: string | undefined,
  outcome: { success: boolean; errorMessage?: string },
) => Promise<void>;

/** A row the owner writes about its own work, for the audit page. */
export interface OwnAuditEntry {
  /** The live request, for the IP address and user agent. */
  request?: unknown;
  action: string;
  resourceType?: string;
  resourceId?: string;
  resourceName?: string;
  details?: string;
  success: boolean;
  errorMessage?: string;
}

export function createAuditCall(manifest: PluginManifest): AuditCall {
  return async (action, details, outcome) => {
    try {
      const { logAudit } = await import("../audit/audit-logger.js");
      await logAudit({
        userId: getActor() ?? null,
        username: `plugin:${manifest.id}`,
        action: `plugin_${action}`,
        resourceType: "plugin",
        resourceId: manifest.id,
        resourceName: manifest.name,
        details,
        success: outcome.success,
        errorMessage: outcome.errorMessage,
      });
    } catch {
      // Auditing must never break the caller.
    }
  };
}

export async function recordOwnAudit(
  manifest: PluginManifest,
  entry: OwnAuditEntry,
): Promise<void> {
  try {
    const { getAuditUsername, logAudit } =
      await import("../audit/audit-logger.js");
    const actor = getActor();
    await logAudit({
      ...requestMeta(entry.request),
      userId: actor ?? null,
      username: actor ? await getAuditUsername(actor) : "system",
      action: entry.action,
      resourceType: entry.resourceType ?? "plugin",
      resourceId: entry.resourceId ?? manifest.id,
      resourceName: entry.resourceName ?? manifest.name,
      details: entry.details ?? `via plugin ${manifest.id}`,
      success: entry.success,
      errorMessage: entry.errorMessage,
    });
  } catch {
    // Auditing must never break the caller.
  }
}

/** IP address and user agent off an express request or upgrade request. */
function requestMeta(request: unknown): {
  ipAddress?: string;
  userAgent?: string;
} {
  const req = request as
    | {
        ip?: string;
        headers?: Record<string, unknown>;
        socket?: { remoteAddress?: string };
      }
    | undefined;
  if (!req || typeof req !== "object" || !req.headers) return {};
  const userAgent = req.headers["user-agent"];
  return {
    ipAddress: req.ip || req.socket?.remoteAddress || undefined,
    userAgent: typeof userAgent === "string" ? userAgent : undefined,
  };
}

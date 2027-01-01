/**
 * Audit rows for what a plugin or a built-in feature did. Attribution comes
 * from the runtime (the actor and the owner's own manifest), never from the
 * caller, and a failing audit write never breaks the work it describes.
 */

import type { PluginManifest } from "@termix-ssh/plugin-sdk/manifest";
import type { AuditLogParams } from "../audit/audit-hooks.js";
import { isBuiltInFeatureId } from "../features/list.js";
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

/**
 * Steps inside other work of a built-in feature. They are Termix's own, come
 * many times a minute and would push what people did out of the log. The
 * work itself has its row, like a connection or a changed host.
 */
const INNER_STEPS: ReadonlySet<string> = new Set([
  "as_user",
  "credentials_read",
  "db_client",
  "db_define",
  "fetch",
  "kv_delete",
  "kv_set",
  "ssh_open_transport",
  "ssh_prepare",
  "ssh_resolve_host",
  "ws_public_route",
]);

export function createAuditCall(manifest: PluginManifest): AuditCall {
  const builtIn = isBuiltInFeatureId(manifest.id);
  return async (action, details, outcome) => {
    if (builtIn && outcome.success && INNER_STEPS.has(action)) return;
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
    const { logAudit } = await import("../audit/audit-logger.js");
    await logAudit(await ownAuditLine(manifest, entry));
  } catch {
    // Auditing must never break the caller.
  }
}

/** The same for a community plugin. The line always says which one wrote it. */
export async function recordPluginAudit(
  manifest: PluginManifest,
  entry: OwnAuditEntry,
): Promise<void> {
  try {
    const { logAudit } = await import("../audit/audit-logger.js");
    const line = await ownAuditLine(manifest, entry);
    await logAudit(
      {
        ...line,
        action: clip(line.action, 200),
        resourceType: clip(line.resourceType, 200),
        resourceId: clip(line.resourceId, 500),
        resourceName: clip(line.resourceName, 500),
        details: markDetails(manifest.id, entry.details),
        userAgent: line.userAgent && clip(line.userAgent, 500),
        ipAddress: line.ipAddress && clip(line.ipAddress, 100),
        errorMessage: line.errorMessage && clip(line.errorMessage, 1000),
        success: line.success === true,
      },
      manifest.id,
    );
  } catch {
    // Auditing must never break the caller.
  }
}

async function ownAuditLine(
  manifest: PluginManifest,
  entry: OwnAuditEntry,
): Promise<AuditLogParams> {
  const { getAuditUsername } = await import("../audit/audit-logger.js");
  const actor = getActor();
  return {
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
  };
}

function clip(value: unknown, length: number): string {
  return String(value ?? "").slice(0, length);
}

/** Details that are a JSON object stay one, with the plugin added. */
function markDetails(pluginId: string, details: unknown): string {
  if (details === undefined || details === null || details === "") {
    return `via plugin ${pluginId}`;
  }
  const text = clip(details, 4000);
  if (text.startsWith("{")) {
    try {
      return JSON.stringify({ ...JSON.parse(text), plugin: pluginId });
    } catch {
      // Not JSON after all.
    }
  }
  return `${text} (via plugin ${pluginId})`;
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

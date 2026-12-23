import type { PluginAuditEntry } from "../plugins/sdk/backend.js";
import type { AuditLogRecord } from "../database/repositories/audit-log-repository.js";
import { sqlTimestampToIso } from "../database/repositories/sql-timestamp.js";

/** A stored audit line the way plugins, exports and collectors get it. */
export function auditEntry(row: AuditLogRecord): PluginAuditEntry {
  return {
    id: row.id,
    timestamp: sqlTimestampToIso(String(row.timestamp)),
    userId: row.userId ?? null,
    username: row.username,
    action: row.action,
    resourceType: row.resourceType,
    resourceId: row.resourceId ?? null,
    resourceName: row.resourceName ?? null,
    details: row.details ?? null,
    ipAddress: row.ipAddress ?? null,
    userAgent: row.userAgent ?? null,
    success: Boolean(row.success),
    errorMessage: row.errorMessage ?? null,
    hash: row.hash ?? null,
    prevHash: row.prevHash ?? null,
  };
}

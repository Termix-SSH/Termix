import type { Request } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../audit/audit-logger.js";

/** One audit line for a change to who may do what. Never stops the change. */
export async function auditChange(
  req: Request,
  action: string,
  resource: { type: string; id: string | number; name?: string | null },
  details: Record<string, unknown> = {},
): Promise<void> {
  try {
    const userId = (req as AuthenticatedRequest).userId;
    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId,
      username: await getAuditUsername(userId),
      action,
      resourceType: resource.type,
      resourceId: String(resource.id),
      resourceName: resource.name ?? undefined,
      details: JSON.stringify(details),
      ipAddress,
      userAgent,
      success: true,
    });
  } catch {
    // logAudit reports its own problems.
  }
}

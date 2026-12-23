import type { Request } from "express";
import type { AuthenticatedRequest } from "../../types/index.js";
import { getAuditUsername, getRequestMeta, logAudit } from "./audit-logger.js";

export const REVEAL_SECRET = "reveal_secret";

export interface RevealedSecret {
  resourceType: "host" | "credential" | "user";
  resourceId: string | number;
  resourceName?: string | null;
  /** Names of what was sent, never the values. */
  fields: string[];
  protocol?: string;
}

/** Call it before a saved secret is sent to a person. */
export async function auditSecretReveal(
  req: Request,
  secret: RevealedSecret,
): Promise<void> {
  if (secret.fields.length === 0) return;
  const { userId } = req as AuthenticatedRequest;
  await logAudit({
    userId,
    username: await getAuditUsername(userId),
    action: REVEAL_SECRET,
    resourceType: secret.resourceType,
    resourceId: String(secret.resourceId),
    resourceName: secret.resourceName ?? undefined,
    details: JSON.stringify({
      fields: secret.fields,
      ...(secret.protocol ? { protocol: secret.protocol } : {}),
    }),
    ...getRequestMeta(req),
    success: true,
  });
}

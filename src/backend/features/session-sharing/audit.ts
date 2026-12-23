import type { Request } from "express";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import type { FeatureLog } from "../types.js";
import { liveSession } from "./live.js";
import type { ShareRow } from "./repository.js";
import type { Viewer } from "./visits.js";

export const GUEST = "Guest";

export type ShareAudit = (
  action: "created" | "ended" | "joined" | "wrong_password",
  share: ShareRow,
  actor: Viewer,
) => void;

/** The person behind a request. No userId is a guest. */
export function viewerOf(req: Request, label = GUEST): Viewer {
  const userId = (req as Request & { userId?: string }).userId ?? null;
  return { userId, label, ...getRequestMeta(req) };
}

/** Writes what happens to a share to the audit log. */
export function createShareAudit(log: Pick<FeatureLog, "error">): ShareAudit {
  const write = async (...[action, share, actor]: Parameters<ShareAudit>) =>
    logAudit({
      userId: actor.userId,
      username: actor.userId ? await getAuditUsername(actor.userId) : GUEST,
      action: `session_share_${action}`,
      resourceType: "session_share",
      resourceId: share.id,
      resourceName:
        liveSession(share.protocol, share.sessionId)?.hostName ??
        `#${share.hostId}`,
      details: JSON.stringify({
        protocol: share.protocol,
        type: share.shareType,
        permission: share.permissionLevel,
        expiresAt: share.expiresAt,
      }),
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      success: action !== "wrong_password",
    });
  return (...entry) => {
    write(...entry).catch((error) =>
      log.error("Could not write the audit log", error),
    );
  };
}

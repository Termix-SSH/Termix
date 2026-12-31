import type { Request } from "express";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import type { FeatureContext } from "../types.js";
import { adminSetting, AUDIT_PERMISSION } from "./policy.js";
import type {
  AccessAction,
  RecordingRepository,
  RecordingRow,
} from "./repository.js";

const AUDIT_ACTION: Record<AccessAction | "deleted", string> = {
  viewed: "recording_viewed",
  downloaded: "recording_downloaded",
  verified: "recording_verified",
  "hold-on": "recording_hold_on",
  "hold-off": "recording_hold_off",
  deleted: "recording_deleted",
};

const ALERT_LABEL: Partial<Record<AccessAction | "deleted", string>> = {
  viewed: "watched",
  downloaded: "downloaded",
};

/** A player reads one recording in many ranges. That is one view. */
const SAME_VIEW_MS = 10 * 60_000;
const MAX_REMEMBERED = 2000;

export type AccessLog = ReturnType<typeof createAccessLog>;

/** What a recording is called in the audit log and in alerts. */
export function recordingName(row: RecordingRow): string {
  const owner = row.username ?? row.userId ?? "unknown";
  return `${owner} on ${row.target ?? (row.hostId ? `#${row.hostId}` : "unknown")}`;
}

/**
 * Writes who opened a recording to the audit log and to the recording's own
 * history, and alerts auditors when an admin asked for that.
 */
export function createAccessLog(
  ctx: Pick<FeatureContext, "notify" | "log">,
  repository: RecordingRepository,
) {
  const recent = new Map<string, number>();

  async function record(
    action: AccessAction | "deleted",
    row: RecordingRow,
    req: Request,
    details?: string,
  ): Promise<void> {
    const userId = (req as Request & { userId?: string }).userId ?? null;
    const username = userId ? await getAuditUsername(userId) : "unknown";
    const name = recordingName(row);
    await logAudit({
      userId,
      username,
      action: AUDIT_ACTION[action],
      resourceType: "session_recording",
      resourceId: String(row.id),
      resourceName: name,
      details,
      success: true,
      ...getRequestMeta(req),
    });
    if (action !== "deleted") {
      await repository
        .addAccess({
          recordingId: row.id,
          userId,
          username,
          action,
          ip: req.ip ?? null,
        })
        .catch((error) =>
          ctx.log.error("Could not save who opened a recording", error),
        );
    }

    const label = ALERT_LABEL[action];
    if (!label || !userId) return;
    const mode = await adminSetting<string>("alertOnAccess");
    if (mode !== "all" && !(mode === "others" && userId !== row.userId)) return;
    await ctx.notify
      .send({
        title: `${username} ${label} a session of ${name}`,
        severity: "info",
        category: "session-recording.accessed",
        audience: { permission: AUDIT_PERMISSION },
        dedupeKey: `${action}:${row.id}:${userId}:${Math.floor(Date.now() / 3_600_000)}`,
        link: { tab: "session-logs" },
        context: {
          ...(row.hostId ? { hostId: row.hostId } : {}),
          hostName: row.target ?? undefined,
        },
      })
      .catch(() => {});
  }

  /** For the audit log only, and never with what the note says. */
  async function noted(
    action: "added" | "changed" | "deleted",
    row: RecordingRow,
    req: Request,
    note: { id: number; username: string | null },
  ): Promise<void> {
    const userId = (req as Request & { userId?: string }).userId ?? null;
    await logAudit({
      userId,
      username: userId ? await getAuditUsername(userId) : "unknown",
      action: `recording_note_${action}`,
      resourceType: "session_recording",
      resourceId: String(row.id),
      resourceName: recordingName(row),
      details: `Note ${note.id} by ${note.username ?? "unknown"}`,
      success: true,
      ...getRequestMeta(req),
    });
  }

  return {
    record,
    noted,
    /** One line per view or download, however many ranges it takes. */
    async opened(
      action: "viewed" | "downloaded",
      row: RecordingRow,
      req: Request,
      fromStart: boolean,
    ): Promise<void> {
      const userId = (req as Request & { userId?: string }).userId ?? "";
      const key = `${userId}:${row.id}:${action}`;
      const now = Date.now();
      const last = recent.get(key) ?? 0;
      if (!fromStart && now - last < SAME_VIEW_MS) return;
      if (recent.size >= MAX_REMEMBERED) recent.clear();
      recent.set(key, now);
      await record(action, row, req);
    },
  };
}

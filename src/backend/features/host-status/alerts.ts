import { eq } from "drizzle-orm";
import { hosts } from "../../database/db/schema.js";
import type { FeatureContext } from "../types.js";
import { TOPIC_PROBLEM_RESOLVED } from "../shared/problems.js";
import type { HostStatusPayload } from "./status-service.js";

async function hostName(ctx: FeatureContext, hostId: number): Promise<string> {
  try {
    const rows = await ctx.db
      .client()
      .select({ name: hosts.name })
      .from(hosts)
      .where(eq(hosts.id, hostId))
      .limit(1);
    if (rows[0]?.name) return rows[0].name;
  } catch {
    // The id is enough.
  }
  return `#${hostId}`;
}

/** Tells the host's owner when it goes down and when it is back. */
export async function sendStatusAlert(
  ctx: FeatureContext,
  payload: HostStatusPayload,
): Promise<void> {
  const problem = `host-status:${payload.hostId}`;
  // The first reading after a start has nothing to compare with, but a host
  // that came back meanwhile is no longer down.
  if (payload.previous === null) {
    if (payload.online) {
      ctx.events.emit(TOPIC_PROBLEM_RESOLVED, { key: problem });
    }
    return;
  }
  if ((await ctx.settings.get<boolean>("alertOnOffline")) === false) return;
  const name = await hostName(ctx, payload.hostId);
  await ctx.notify.send({
    title: payload.online ? `${name} is back online` : `${name} is offline`,
    severity: payload.online ? "success" : "critical",
    category: payload.online ? "host-status.online" : "host-status.offline",
    audience: { userId: payload.ownerUserId },
    dedupeKey: `host-status:${payload.hostId}:${payload.status}`,
    context: {
      hostId: payload.hostId,
      hostName: name,
      ...(payload.online ? { resolvesKey: problem } : { problemKey: problem }),
    },
  });
}

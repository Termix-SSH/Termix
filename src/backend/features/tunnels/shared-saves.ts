import type { FeatureContext } from "../types.js";
import type { TunnelConnection } from "./types.js";

export const OTHER_HOST_ERROR =
  "Only the host's owner can start a tunnel to another host by itself";

const HERE = new Set(["", "localhost", "127.0.0.1"]);

/**
 * Tunnels that start by themselves run as the host's owner. So someone the
 * host is shared with may keep or remove the owner's, but not add one that
 * goes through another host. Must run as the user who saves.
 */
export async function sharedSaveRefusal(
  ctx: FeatureContext,
  hostId: number,
  next: TunnelConnection[],
  stored: TunnelConnection[],
): Promise<string | null> {
  const added = next.filter(
    (connection) =>
      connection?.autoStart &&
      !HERE.has(String(connection.endpointHost ?? "").trim()) &&
      !stored.some((old) => sameRoute(old, connection)),
  );
  if (added.length === 0) return null;
  const access = await ctx.hosts.checkAccess(hostId, "edit");
  return access.isOwner ? null : OTHER_HOST_ERROR;
}

/** The same tunnel as far as where it goes, whatever its retry settings. */
function sameRoute(a: TunnelConnection, b: TunnelConnection): boolean {
  const route = (c: TunnelConnection) =>
    JSON.stringify([
      Boolean(c.autoStart),
      c.mode ?? c.tunnelType ?? "local",
      c.tunnelType ?? null,
      c.scope ?? "s2s",
      c.bindHost ?? "",
      c.targetHost ?? "",
      String(c.endpointHost ?? "").trim(),
      Number(c.sourcePort) || 0,
      Number(c.endpointPort) || 0,
      c.listenSocket ?? "",
      c.targetSocket ?? "",
    ]);
  return route(a) === route(b);
}

import { createCurrentHostResolutionRepository } from "../database/repositories/factory.js";
import { parseArray } from "../utils/values.js";
import { stripIpv6Brackets } from "./ssh-dns.js";

/** The saved host a jump chain is opened for, and the address it goes to. */
export interface JumpTarget {
  hostId: number;
  ip: string;
  /** Set for SSH, which only ever goes to the saved port. */
  port?: number;
}

const sameAddress = (a: string, b: string) =>
  stripIpv6Brackets(a).toLowerCase() === stripIpv6Brackets(b).toLowerCase();

/**
 * Someone a host is shared with reaches it through its jump hosts, also when
 * those are not shared with them. They sign in as the host's owner then. Only
 * for the hops and the address the owner saved, and only the owner's own
 * hosts: one that was shared with the owner is not theirs to pass on.
 */
export async function lentJumpHosts(
  target: JumpTarget,
  userId: string,
): Promise<{ ownerId: string; hostIds: Set<number> } | null> {
  if (!Number.isSafeInteger(target.hostId) || target.hostId <= 0) return null;
  const { PermissionManager } = await import("../rbac/permission-manager.js");
  const access = await PermissionManager.getInstance().canAccessHost(
    userId,
    target.hostId,
    "connect",
  );
  if (!access.hasAccess || access.isOwner) return null;

  const repository = createCurrentHostResolutionRepository();
  const host = (await repository.listHostsByIds([target.hostId])).get(
    target.hostId,
  );
  if (!host || !sameAddress(host.ip, target.ip)) return null;
  if (target.port !== undefined && target.port !== (host.port || 22)) {
    return null;
  }
  const hops = await repository.listHostsByIds(
    parseArray(host.jumpHosts)
      .map((hop) => Number((hop as { hostId?: unknown } | null)?.hostId))
      .filter((id) => Number.isSafeInteger(id) && id > 0),
  );
  return {
    ownerId: host.userId,
    hostIds: new Set(
      [...hops.values()]
        .filter((hop) => hop.userId === host.userId)
        .map((hop) => hop.id),
    ),
  };
}

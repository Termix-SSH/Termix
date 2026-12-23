/**
 * The hosts the acting user can reach, for features and for ctx.hosts.
 *
 * Every call works out the user from the actor, never from an argument, and
 * asks the same RBAC and API key rules the host routes use.
 */

import type {
  PluginHostAccess,
  PluginHostProbeTarget,
  PluginHostShareLevel,
  PluginHostSummary,
} from "../plugins/sdk/backend.js";
import { getActor, getActorTrail } from "../plugins/actor.js";
import { loadProbeTargets } from "../plugins/ctx-probe.js";
import {
  hostStatus,
  type HostStatusProvider,
} from "../plugins/host-status-provider.js";
import { recentActivity } from "../plugins/activity-provider.js";
import { keyGrantAllowsHost } from "../operations/key-scopes.js";
import { probeAllowedHostIds } from "./connect-policy.js";
import { hostSessionStatus } from "./host-session-status.js";

function actingUser(): string {
  const actor = getActor();
  if (!actor) {
    throw new Error(
      "ctx.hosts needs an acting user: call it inside a request or ctx.asUser",
    );
  }
  return actor;
}

async function hostAccess(
  userId: string,
  hostId: number,
  level: PluginHostShareLevel,
) {
  const { PermissionManager } = await import("../utils/permission-manager.js");
  return PermissionManager.getInstance().canAccessHost(userId, hostId, level);
}

function toSummary(host: PluginHostSummary): PluginHostSummary {
  return {
    id: host.id,
    userId: host.userId,
    name: host.name,
    ip: host.ip,
    port: host.port,
    username: host.username,
    tags: host.tags,
    folder: host.folder,
    authType: host.authType,
  };
}

/** With no actor it is background work of the server itself, which may. */
async function actorMayReach(hostId: number): Promise<boolean> {
  const actor = getActor();
  if (!actor) return true;
  return (await hostAccess(actor, hostId, "connect")).hasAccess;
}

export async function listVisibleHosts(): Promise<PluginHostSummary[]> {
  const userId = actingUser();
  const {
    createCurrentHostResolutionRepository,
    createCurrentRoleRepository,
    createCurrentRbacAccessRepository,
  } = await import("../database/repositories/factory.js");
  const repository = createCurrentHostResolutionRepository();

  const owned = await repository.findHostsByUserId(userId);
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grants =
    await createCurrentRbacAccessRepository().listVisibleHostAccessEntries(
      userId,
      roleIds,
    );
  const sharedRows = await repository.listHostRowsForAccessList(userId, grants);

  const byId = new Map<number, PluginHostSummary>();
  for (const host of owned) byId.set(host.id, toSummary(host));
  for (const host of sharedRows) {
    if (!byId.has(host.id)) byId.set(host.id, toSummary(host));
  }
  // A key held to some hosts sees only those.
  const grant = getActorTrail().apiKeyGrant;
  return [...byId.values()].filter((host) =>
    keyGrantAllowsHost(grant, host.id),
  );
}

export async function getVisibleHost(
  hostId: number,
): Promise<PluginHostSummary | null> {
  if (!keyGrantAllowsHost(getActorTrail().apiKeyGrant, hostId)) return null;
  const userId = actingUser();
  if (!(await hostAccess(userId, hostId, "connect")).hasAccess) return null;

  const { createCurrentHostResolutionRepository } =
    await import("../database/repositories/factory.js");
  const repository = createCurrentHostResolutionRepository();
  const ownerId = (await repository.findHostOwnerId(hostId)) ?? userId;
  const host = await repository.findHostById(hostId, ownerId);
  return host ? toSummary(host) : null;
}

export async function checkHostAccess(
  hostId: number,
  level: PluginHostShareLevel,
): Promise<PluginHostAccess> {
  if (!keyGrantAllowsHost(getActorTrail().apiKeyGrant, hostId)) {
    return { hasAccess: false, isOwner: false, isShared: false };
  }
  const access = await hostAccess(actingUser(), hostId, level);
  return {
    hasAccess: access.hasAccess,
    isOwner: access.isOwner,
    isShared: access.isShared,
    permissionLevel: access.permissionLevel as PluginHostShareLevel | undefined,
    expiresAt: access.expiresAt,
  };
}

/**
 * Counts an open session on a host. Synchronous so a transport can call it
 * from an ssh2 "ready" handler; the session only counts once the actor's
 * access to the host is confirmed.
 */
export function trackHostSession(hostId: number): () => void {
  let release: (() => void) | null = null;
  let stopped = false;
  void actorMayReach(hostId)
    .then((allowed) => {
      if (allowed && !stopped) release = hostSessionStatus.register(hostId);
    })
    .catch(() => {});
  return () => {
    stopped = true;
    release?.();
    release = null;
  };
}

export async function recordHostActivity(
  hostId: number,
  type: string,
  hostName: string,
): Promise<void> {
  const userId = actingUser();
  if (!(await actorMayReach(hostId))) return;
  await recentActivity.record(userId, { type, hostId, hostName });
}

export async function visibleProbeTargets(filter?: {
  hostIds?: number[];
}): Promise<PluginHostProbeTarget[]> {
  const actor = getActor();
  if (!actor) {
    throw new Error("ctx.hosts.probeTargets needs an acting user");
  }
  const ids = filter?.hostIds?.filter((id) => Number.isInteger(id));
  const targets = await loadProbeTargets(actor, ids);
  const allowed = await probeAllowedHostIds(
    actor,
    targets.map((target) => Number(target.id)),
  );
  return targets.filter((target) => allowed.has(Number(target.id)));
}

/** hostStatus for hosts the actor can reach. */
export const visibleHostStatus = {
  get: async (hostId: number) =>
    (await actorMayReach(hostId)) ? hostStatus.get(hostId) : null,
  check: async (hostId: number) =>
    (await actorMayReach(hostId)) ? hostStatus.check(hostId) : null,
  /** Synchronous for the same reason as trackHostSession. */
  reportLogin: (
    hostId: number,
    outcome: Parameters<HostStatusProvider["reportLogin"]>[1],
  ): void => {
    void actorMayReach(hostId)
      .then((allowed) => {
        if (allowed) hostStatus.reportLogin(hostId, outcome);
      })
      .catch(() => {});
  },
};

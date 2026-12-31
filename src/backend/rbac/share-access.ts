// Who may manage a share, how long it may last, and dropping shares that were
// passed on by someone who has lost that right.
import {
  createCurrentCredentialAccessRepository,
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
} from "../database/repositories/factory.js";
import { userEvents } from "../http/user-events.js";
import { accessChanged } from "./access-changed.js";
import {
  PermissionManager,
  SHARE_PERMISSION_LEVELS,
  type SharePermissionLevel,
} from "./permission-manager.js";

const permissionManager = PermissionManager.getInstance();

export const CREDENTIAL_LEVELS = ["use", "manage"] as const;
export type CredentialLevel = (typeof CREDENTIAL_LEVELS)[number];

export function isSharePermissionLevel(
  value: unknown,
): value is SharePermissionLevel {
  return SHARE_PERMISSION_LEVELS.includes(value as SharePermissionLevel);
}

export function expiryFromDuration(durationHours: unknown): string | null {
  if (durationHours && typeof durationHours === "number" && durationHours > 0) {
    const expiryDate = new Date();
    expiryDate.setTime(expiryDate.getTime() + durationHours * 60 * 60 * 1000);
    return expiryDate.toISOString();
  }
  return null;
}

// Sharing is controlled by the owner or any recipient holding "manage".
export async function canManageHostSharing(
  userId: string,
  hostId: number,
): Promise<{
  allowed: boolean;
  isOwner: boolean;
  expiresAt: string | null;
}> {
  const access = await permissionManager.canAccessHost(
    userId,
    hostId,
    "manage",
  );
  return {
    allowed: access.hasAccess,
    isOwner: access.isOwner,
    expiresAt: access.isShared ? (access.expiresAt ?? null) : null,
  };
}

/**
 * A recipient who manages sharing can't hand out (or give themselves) access
 * that outlives their own grant.
 */
export function clampToGrantorExpiry(
  expiresAt: string | null,
  grantorExpiresAt: string | null,
): string | null {
  if (!grantorExpiresAt) return expiresAt;
  if (!expiresAt) return grantorExpiresAt;
  return new Date(expiresAt) < new Date(grantorExpiresAt)
    ? expiresAt
    : grantorExpiresAt;
}

/** Owner, or a recipient holding "manage". */
export async function canManageCredentialSharing(
  userId: string,
  credentialId: number,
): Promise<{
  allowed: boolean;
  ownerId: string | null;
  expiresAt?: string | null;
}> {
  const row = await createCurrentCredentialRepository().findById(credentialId);
  if (!row) return { allowed: false, ownerId: null };
  if (row.userId === userId) return { allowed: true, ownerId: row.userId };
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grant = await createCurrentCredentialAccessRepository().findActiveGrant(
    credentialId,
    userId,
    roleIds,
  );
  return {
    allowed: grant?.permissionLevel === "manage",
    ownerId: row.userId,
    expiresAt: grant?.expiresAt ?? null,
  };
}

interface PassedOn {
  id: number;
  userId: string | null;
  roleId: number | null;
  grantedBy: string | null;
  permissionLevel: string;
  expiresAt: string | null;
}

/**
 * The shares that no longer lead back to the owner: whoever gave them can't
 * manage sharing any more. Followed from the owner down, or two people who
 * shared with each other would keep both shares alive.
 */
async function strayGrants<Grant extends PassedOn>(
  grants: Grant[],
  mayAlwaysShare: (userId: string) => Promise<boolean>,
): Promise<Grant[]> {
  const givers = new Map<string, number[]>();
  const managers = new Set<string>();
  const managerRoles = new Set<number>();
  for (const { grantedBy } of grants) {
    if (!grantedBy || givers.has(grantedBy)) continue;
    givers.set(
      grantedBy,
      await createCurrentRoleRepository().listUserRoleIds(grantedBy),
    );
    if (await mayAlwaysShare(grantedBy)) managers.add(grantedBy);
  }
  const mayShare = (userId: string) =>
    managers.has(userId) ||
    (givers.get(userId) ?? []).some((roleId) => managerRoles.has(roleId));

  const now = new Date().toISOString();
  let stray = grants;
  for (;;) {
    const kept = stray.filter((g) => !g.grantedBy || mayShare(g.grantedBy));
    if (kept.length === 0) return stray;
    for (const grant of kept) {
      if (grant.permissionLevel !== "manage") continue;
      if (grant.expiresAt && grant.expiresAt < now) continue;
      if (grant.userId) managers.add(grant.userId);
      if (grant.roleId !== null) managerRoles.add(grant.roleId);
    }
    stray = stray.filter((grant) => !kept.includes(grant));
  }
}

export interface SharedWith {
  userId?: string | null;
  roleId?: number | null;
}

/** Open windows of these people load their host list again. */
async function tellHostsChanged(people: SharedWith[]): Promise<void> {
  const userIds = new Set<string>();
  for (const { userId, roleId } of people) {
    if (userId) userIds.add(userId);
    if (roleId == null) continue;
    for (const id of await createCurrentRoleRepository().listRoleUserIds(
      roleId,
    )) {
      userIds.add(id);
    }
  }
  for (const id of userIds) userEvents.publishAll(id, "hosts-changed", {});
}

/**
 * Drops shares handed out by someone who can no longer share the host. Runs
 * after every change of a share; `changed` is who that share is for.
 */
export async function pruneHostGrants(
  hostId: number,
  changed: SharedWith[] = [],
): Promise<number> {
  const repository = createCurrentRbacAccessRepository();
  const ownerId =
    await createCurrentHostResolutionRepository().findHostOwnerId(hostId);
  const stray = await strayGrants(
    await repository.listHostAccess(hostId),
    async (userId) =>
      userId === ownerId || permissionManager.hasAdminBypass(userId),
  );
  for (const grant of stray)
    await repository.revokeHostAccess(grant.id, hostId);
  accessChanged();
  await tellHostsChanged([...changed, ...stray]);
  return stray.length;
}

/** pruneHostGrants for credential shares. */
export async function pruneCredentialGrants(
  credentialId: number,
): Promise<number> {
  const repository = createCurrentCredentialAccessRepository();
  const owner =
    await createCurrentCredentialRepository().findById(credentialId);
  if (!owner) return 0;
  const stray = await strayGrants(
    await repository.listForCredential(credentialId),
    async (userId) => userId === owner.userId,
  );
  for (const grant of stray) await repository.revoke(grant.id, credentialId);
  return stray.length;
}

/** Prunes everything these users shared, after they lost a role. */
export async function pruneGrantsBy(userIds: string[]): Promise<void> {
  for (const userId of userIds) {
    permissionManager.invalidateUserPermissionCache(userId);
    for (const hostId of await createCurrentRbacAccessRepository().listHostIdsGrantedBy(
      userId,
    )) {
      await pruneHostGrants(hostId);
    }
    for (const credentialId of await createCurrentCredentialAccessRepository().listCredentialIdsGrantedBy(
      userId,
    )) {
      await pruneCredentialGrants(credentialId);
    }
  }
}

/** The host grants that went to the same user or role as a folder rule. */
export function grantsForFolderRule<
  T extends { userId?: string | null; roleId?: number | null },
>(entries: T[], rule: { userId?: string | null; roleId?: number | null }): T[] {
  return entries.filter((entry) =>
    rule.userId
      ? entry.userId === rule.userId
      : rule.roleId != null && entry.roleId === rule.roleId,
  );
}

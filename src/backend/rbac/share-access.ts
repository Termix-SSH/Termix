// Who may manage a share, how long it may last, and dropping shares that were
// passed on by someone who has lost that right.
import {
  createCurrentCredentialAccessRepository,
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
} from "../database/repositories/factory.js";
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

/**
 * Drops shares handed out by someone who can no longer manage sharing on the
 * host, then repeats so shares they passed on further go too.
 */
export async function pruneHostGrants(hostId: number): Promise<number> {
  const repository = createCurrentRbacAccessRepository();
  const ownerId =
    await createCurrentHostResolutionRepository().findHostOwnerId(hostId);
  let removed = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (const grant of await repository.listHostAccess(hostId)) {
      if (!grant.grantedBy || grant.grantedBy === ownerId) continue;
      if ((await canManageHostSharing(grant.grantedBy, hostId)).allowed) {
        continue;
      }
      await repository.revokeHostAccess(grant.id, hostId);
      removed++;
      changed = true;
    }
  }
  return removed;
}

/** pruneHostGrants for credential shares. */
export async function pruneCredentialGrants(
  credentialId: number,
): Promise<number> {
  const repository = createCurrentCredentialAccessRepository();
  const owner =
    await createCurrentCredentialRepository().findById(credentialId);
  if (!owner) return 0;
  let removed = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (const grant of await repository.listForCredential(credentialId)) {
      if (!grant.grantedBy || grant.grantedBy === owner.userId) continue;
      if (
        (await canManageCredentialSharing(grant.grantedBy, credentialId))
          .allowed
      ) {
        continue;
      }
      await repository.revoke(grant.id, credentialId);
      removed++;
      changed = true;
    }
  }
  return removed;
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

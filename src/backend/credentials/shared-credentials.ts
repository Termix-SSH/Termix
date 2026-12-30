import {
  createCurrentCredentialRepository,
  createCurrentUserRepository,
  createCurrentCredentialAccessRepository,
  createCurrentRoleRepository,
} from "../database/repositories/factory.js";
import type { SharedCredentialGrant } from "../database/repositories/credential-access-repository.js";
import type { CredentialRecord } from "../database/repositories/credential-repository.js";
import type { HostResolutionCredentialRecord } from "../database/repositories/host-resolution-repository.js";
import { findUsableCredentials } from "../hosts/usable-credential.js";
import { credentialRowVersion } from "../edits/edit-version.js";
import { formatCredentialOutput } from "./credential-output.js";

/** The owner id if the caller may edit this credential (owner or "manage"), else null. */
export async function resolveEditableCredentialOwner(
  credentialId: number,
  userId: string,
): Promise<string | null> {
  const row = await createCurrentCredentialRepository().findById(credentialId);
  if (!row) return null;
  if (row.userId === userId) return userId;
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grant = await createCurrentCredentialAccessRepository().findActiveGrant(
    credentialId,
    userId,
    roleIds,
  );
  return grant?.permissionLevel === "manage" ? row.userId : null;
}

export async function findSharedCredentialForUser(
  credentialId: number,
  userId: string,
): Promise<Record<string, unknown> | null> {
  const [shared] = await loadSharedCredentials(userId, credentialId);
  return shared ? sharedCredentialOutput(shared) : null;
}

/** Shared credentials shaped like the caller's own, plus who shared them. */
export async function listSharedCredentialsForUser(
  userId: string,
): Promise<Record<string, unknown>[]> {
  return Promise.all(
    (await loadSharedCredentials(userId)).map(sharedCredentialOutput),
  );
}

async function sharedCredentialOutput({
  grant,
  row,
  usable,
  ownerUsername,
}: SharedCredential): Promise<Record<string, unknown>> {
  return {
    ...formatCredentialOutput({
      ...row,
      username: usable?.username ?? row.username,
      publicKey: usable?.publicKey ?? null,
      certPublicKey: usable?.certPublicKey ?? null,
    }),
    isShared: true,
    hasKey: !!row.key,
    hasKeyPassword: !!row.keyPassword,
    ownerUsername,
    permissionLevel: grant.permissionLevel,
    sharedExpiresAt: grant.expiresAt,
    ...(grant.permissionLevel === "manage"
      ? { editVersion: await credentialRowVersion(row) }
      : {}),
  };
}

interface SharedCredential {
  grant: SharedCredentialGrant;
  row: CredentialRecord;
  /** With the secrets, or null when the user has no copy that can be read. */
  usable: HostResolutionCredentialRecord | null;
  ownerUsername: string | null;
}

/** What others share with the user, or only the one credential asked for. */
export async function loadSharedCredentials(
  userId: string,
  credentialId?: number,
): Promise<SharedCredential[]> {
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grants = (
    await createCurrentCredentialAccessRepository().listSharedWithUser(
      userId,
      roleIds,
    )
  ).filter(
    (grant) =>
      credentialId === undefined || grant.credentialId === credentialId,
  );
  if (grants.length === 0) return [];

  const ids = grants.map((grant) => grant.credentialId);
  const [rows, owners, usable] = await Promise.all([
    createCurrentCredentialRepository().listByIds(ids),
    createCurrentUserRepository().listByIds(
      grants.map((grant) => grant.ownerId),
    ),
    findUsableCredentials(ids, userId),
  ]);
  const rowById = new Map(rows.map((row) => [row.id, row]));
  const ownerNames = new Map(owners.map((user) => [user.id, user.username]));
  return grants.flatMap((grant) => {
    const row = rowById.get(grant.credentialId);
    if (!row) return [];
    return {
      grant,
      row,
      usable: usable.get(grant.credentialId) ?? null,
      ownerUsername: ownerNames.get(grant.ownerId) ?? null,
    };
  });
}

import {
  createCurrentCredentialAccessRepository,
  createCurrentCredentialRepository,
  createCurrentHostResolutionRepository,
  createCurrentRoleRepository,
} from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import type { HostResolutionCredentialRecord } from "../database/repositories/host-resolution-repository.js";
import {
  SharedCredentialSecretsManager,
  snapshotAsCredentialRecord,
} from "../rbac/shared-credential-secrets-manager.js";

/**
 * A credential the user may use: their own, or one shared with them (read
 * from their re-encrypted snapshot). This is the one gate that replaces
 * "credentials are a private namespace" - every place that turned a
 * credentialId into secrets goes through here.
 */
export async function findUsableCredential(
  credentialId: number,
  userId: string,
): Promise<HostResolutionCredentialRecord | null> {
  const own =
    await createCurrentHostResolutionRepository().findCredentialByIdForUser(
      credentialId,
      userId,
    );
  if (own) return own;

  const row = await createCurrentCredentialRepository().findById(credentialId);
  if (!row || row.userId === userId) return null;
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grant = await createCurrentCredentialAccessRepository().findActiveGrant(
    credentialId,
    userId,
    roleIds,
  );
  if (!grant) return null;

  const manager = SharedCredentialSecretsManager.getInstance();
  let data = await manager.getSecretForUser(credentialId, userId);
  if (!data) {
    // No snapshot yet (granted while this user's key was unavailable).
    await manager.snapshotForUser(grant.id, credentialId, userId, row.userId);
    data = await manager.getSecretForUser(credentialId, userId);
  }
  return data
    ? snapshotAsCredentialRecord(credentialId, row.userId, data)
    : null;
}

/**
 * findUsableCredential for a list. One that can't be used or read is left
 * out.
 */
export async function findUsableCredentials(
  credentialIds: number[],
  userId: string,
): Promise<Map<number, HostResolutionCredentialRecord>> {
  const found =
    await createCurrentHostResolutionRepository().listCredentialsByIdsForUser(
      credentialIds,
      userId,
    );
  const missing = new Set(credentialIds.filter((id) => !found.has(id)));
  if (missing.size === 0) return found;

  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grants = (
    await createCurrentCredentialAccessRepository().listSharedWithUser(
      userId,
      roleIds,
    )
  ).filter((grant) => missing.has(grant.credentialId));
  if (grants.length === 0) return found;

  const manager = SharedCredentialSecretsManager.getInstance();
  const copies = await manager.listSecretsForUser(userId);
  for (const { credentialId, ownerId } of grants) {
    const data = copies.get(credentialId);
    // Without a copy that can be read, the single lookup makes one.
    const usable = data
      ? snapshotAsCredentialRecord(credentialId, ownerId, data)
      : await findUsableCredential(credentialId, userId).catch((error) => {
          databaseLogger.warn("Could not read a shared credential", {
            operation: "shared_credential_read",
            credentialId,
            userId,
            error: getErrorMessage(error),
          });
          return null;
        });
    if (usable) found.set(credentialId, usable);
  }
  return found;
}

/**
 * Whether the user may see a credential's secret, not just connect with it.
 * Owners and manage grants may; a use grant only lets the server connect.
 */
export async function canRevealCredential(
  credentialId: number,
  userId: string,
): Promise<boolean> {
  const row = await createCurrentCredentialRepository().findById(credentialId);
  if (!row) return false;
  if (row.userId === userId) return true;
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grant = await createCurrentCredentialAccessRepository().findActiveGrant(
    credentialId,
    userId,
    roleIds,
  );
  return grant?.permissionLevel === "manage";
}

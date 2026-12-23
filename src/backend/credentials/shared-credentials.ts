import {
  createCurrentCredentialRepository,
  createCurrentUserRepository,
  createCurrentCredentialAccessRepository,
  createCurrentRoleRepository,
} from "../database/repositories/factory.js";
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
  const shared = (await listSharedCredentialsForUser(userId)).find(
    (cred) => cred.id === credentialId,
  );
  return shared ?? null;
}

/** Shared credentials shaped like the caller's own, plus who shared them. */
export async function listSharedCredentialsForUser(
  userId: string,
): Promise<Record<string, unknown>[]> {
  const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
  const grants =
    await createCurrentCredentialAccessRepository().listSharedWithUser(
      userId,
      roleIds,
    );
  if (grants.length === 0) return [];
  const credentialRepository = createCurrentCredentialRepository();
  const userRepository = createCurrentUserRepository();
  const { findUsableCredential } =
    await import("../hosts/usable-credential.js");
  const results: Record<string, unknown>[] = [];
  for (const grant of grants) {
    const row = await credentialRepository.findById(grant.credentialId);
    if (!row) continue;
    let secrets: Record<string, unknown> | null = null;
    try {
      secrets = (await findUsableCredential(
        grant.credentialId,
        userId,
      )) as Record<string, unknown> | null;
    } catch {
      secrets = null;
    }
    const owner = await userRepository.findById(grant.ownerId);
    results.push({
      ...formatCredentialOutput({
        ...row,
        username: secrets?.username ?? row.username,
        publicKey: secrets?.publicKey ?? null,
        certPublicKey: secrets?.certPublicKey ?? null,
      }),
      isShared: true,
      ownerUsername: owner?.username ?? null,
      permissionLevel: grant.permissionLevel,
      sharedExpiresAt: grant.expiresAt,
      ...(grant.permissionLevel === "manage"
        ? { editVersion: await credentialRowVersion(row) }
        : {}),
    });
  }
  return results;
}

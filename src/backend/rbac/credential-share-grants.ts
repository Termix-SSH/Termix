// Writes the access rows for a shared credential and the recipients' copies.
import { createCurrentCredentialAccessRepository } from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import type { CredentialLevel } from "./share-access.js";
import type { ShareTarget } from "./share-targets.js";

export async function grantCredentialShares(share: {
  credentialId: number;
  ownerId: string;
  grantedBy: string;
  targets: ShareTarget[];
  permissionLevel: CredentialLevel;
  expiresAt: string | null;
}): Promise<void> {
  const { credentialId, ownerId, targets, permissionLevel, expiresAt } = share;
  const accessRepository = createCurrentCredentialAccessRepository();
  const { SharedCredentialSecretsManager } =
    await import("./shared-credential-secrets-manager.js");
  const manager = SharedCredentialSecretsManager.getInstance();

  for (const target of targets) {
    if (target.type === "user" && target.id === ownerId) continue;
    const grant = await accessRepository.upsert({
      credentialId,
      grantedBy: share.grantedBy,
      permissionLevel,
      expiresAt,
      target:
        target.type === "user"
          ? { targetType: "user", targetUserId: target.id as string }
          : { targetType: "role", targetRoleId: target.id as number },
    });
    try {
      if (target.type === "user") {
        await manager.snapshotForUser(
          grant.id,
          credentialId,
          target.id as string,
          ownerId,
        );
      } else {
        await manager.snapshotForRole(
          grant.id,
          credentialId,
          target.id as number,
          ownerId,
        );
      }
    } catch (snapshotError) {
      databaseLogger.warn("Credential shared but secret snapshot failed", {
        operation: "rbac_credential_share_snapshot_failed",
        credentialId,
        accessId: grant.id,
        error: getErrorMessage(snapshotError),
      });
    }
  }
}

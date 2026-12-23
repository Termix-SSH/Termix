// Writes the access rows for a shared host and the recipients' secret copies.
import { createCurrentRbacAccessRepository } from "../database/repositories/factory.js";
import { databaseLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import type { SharePermissionLevel } from "./permission-manager.js";
import type { ShareTarget } from "./share-targets.js";

export interface HostShareResult {
  type: "user" | "role";
  id: string | number;
  accessId: number;
  created: boolean;
}

export async function grantHostShares(share: {
  hostId: number;
  ownerId: string;
  grantedBy: string;
  targets: ShareTarget[];
  permissionLevel: SharePermissionLevel;
  expiresAt: string | null;
  /** Log operation when a secret copy fails. */
  snapshotFailedOperation: string;
}): Promise<HostShareResult[]> {
  const { hostId, ownerId, targets, permissionLevel, expiresAt } = share;
  const rbacAccessRepository = createCurrentRbacAccessRepository();
  const { SharedHostSecretsManager } =
    await import("./shared-host-secrets-manager.js");
  const secretsManager = SharedHostSecretsManager.getInstance();
  const results: HostShareResult[] = [];

  for (const target of targets) {
    const accessGrant = await rbacAccessRepository.upsertHostAccess({
      hostId,
      grantedBy: share.grantedBy,
      permissionLevel,
      expiresAt,
      ...(target.type === "user"
        ? { targetType: "user" as const, targetUserId: target.id as string }
        : { targetType: "role" as const, targetRoleId: target.id as number }),
    });

    try {
      if (target.type === "user") {
        await secretsManager.snapshotForUser(
          accessGrant.id,
          hostId,
          target.id as string,
          ownerId,
        );
      } else {
        await secretsManager.snapshotForRole(
          accessGrant.id,
          hostId,
          target.id as number,
          ownerId,
        );
      }
    } catch (snapshotError) {
      databaseLogger.warn("Share created but secret snapshot failed", {
        operation: share.snapshotFailedOperation,
        hostId,
        accessId: accessGrant.id,
        error: getErrorMessage(snapshotError),
      });
    }

    results.push({
      type: target.type,
      id: target.id,
      accessId: accessGrant.id,
      created: accessGrant.created,
    });
  }
  return results;
}

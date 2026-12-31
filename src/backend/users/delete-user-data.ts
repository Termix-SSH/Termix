import { jobs } from "../jobs/jobs.js";
import { authLogger } from "../logging/logger.js";
import { PermissionManager } from "../rbac/permission-manager.js";
import { recentActivity } from "../plugins/activity-provider.js";
import { clearTrash } from "../trash/trash.js";
import { clearPasswordReset } from "./password-reset.js";
import {
  createCurrentApiKeyRepository,
  createCurrentAuditLogRepository,
  createCurrentOperationRepository,
  createCurrentCredentialRepository,
  createCurrentHostFolderRepository,
  createCurrentHostRepository,
  createCurrentHostResolutionRepository,
  createCurrentHostSidebarPreferenceRepository,
  createCurrentHostTemplateRepository,
  createCurrentSmartFolderRepository,
  createCurrentCredentialSidebarPreferenceRepository,
  createCurrentUiPreferenceRepository,
  createCurrentFrameRegistrationRepository,
  createCurrentOpenTabRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
  createCurrentSessionRepository,
  createCurrentSettingsRepository,
  createCurrentSharedHostSecretsRepository,
  createCurrentSshCredentialUsageRepository,
  createCurrentLoginHistoryRepository,
  createCurrentTrustedDeviceRepository,
  createCurrentUserPictureRepository,
  createCurrentUserPreferenceRepository,
  createCurrentUserRepository,
  createCurrentSharedCredentialSecretsRepository,
  createCurrentCredentialAccessRepository,
} from "../database/repositories/factory.js";

export async function deleteUserAndRelatedData(
  userId: string,
  options: { successorUserId?: string } = {},
): Promise<void> {
  try {
    // Whatever they deleted earlier does not go to a successor.
    await clearTrash(userId);

    // With a successor, hosts and credentials (and the shares on them)
    // change owner instead of disappearing with the account.
    if (options.successorUserId) {
      const { transferOwnership } = await import("./transfer-ownership.js");
      await transferOwnership(userId, options.successorUserId);
    }

    // Signed out first, so nothing new is written while the rest goes.
    await createCurrentSessionRepository().revokeAllForUser(userId);
    await createCurrentApiKeyRepository().deleteByUserId(userId);
    await createCurrentTrustedDeviceRepository().deleteByUserId(userId);
    jobs.dropOwner(userId);

    await createCurrentSharedHostSecretsRepository().deleteByTargetUserId(
      userId,
    );
    await createCurrentSharedCredentialSecretsRepository().deleteByTargetUserId(
      userId,
    );
    await createCurrentCredentialAccessRepository().deleteForUserReferences(
      userId,
    );

    await createCurrentRbacAccessRepository().deleteHostAccessForUserReferences(
      userId,
    );

    await createCurrentLoginHistoryRepository().deleteByUserId(userId);

    await createCurrentRoleRepository().removeAllRolesFromUser(userId);
    await createCurrentAuditLogRepository().anonymizeByUserId(userId);
    await createCurrentOperationRepository().anonymizeUser(userId);

    await createCurrentSshCredentialUsageRepository().deleteByUserId(userId);

    await recentActivity.deleteByUserId(userId);

    await createCurrentHostFolderRepository().deleteByUserId(userId);

    await createCurrentHostSidebarPreferenceRepository().deleteByUserId(userId);
    await createCurrentHostTemplateRepository().deleteByUserId(userId);
    await createCurrentSmartFolderRepository().deleteByUserId(userId);
    await createCurrentCredentialSidebarPreferenceRepository().deleteByUserId(
      userId,
    );
    await createCurrentUiPreferenceRepository().deleteByUserId(userId);
    await createCurrentFrameRegistrationRepository().deleteByUserId(userId);
    const hostIds =
      await createCurrentHostResolutionRepository().listOwnedHostIds(userId);
    await createCurrentHostRepository().deleteByUserId(userId);
    await createCurrentCredentialRepository().deleteByUserId(userId);

    // Plugin tables with a refUser() column cascade on the user row.

    await createCurrentOpenTabRepository().deleteByUserId(userId);
    await createCurrentUserPreferenceRepository().deleteByUserId(userId);
    await createCurrentUserPictureRepository().delete(userId);

    await createCurrentSettingsRepository().deleteLike(`user_%_${userId}`);
    await clearPasswordReset(userId);

    await createCurrentUserRepository().delete(userId);

    PermissionManager.getInstance().invalidateUserPermissionCache(userId);
    // Plugins drop or anonymize their own rows on user.deleted, or rely on
    // their refUser() foreign keys cascading.
    const { pluginEvents, TOPICS } = await import("../plugins/events.js");
    pluginEvents.emit(TOPICS.userDeleted, { userId });
    for (const hostId of hostIds) {
      pluginEvents.emit(TOPICS.hostDeleted, { hostId, userId });
    }

    authLogger.success("User and all related data deleted successfully", {
      operation: "delete_user_and_related_data_complete",
      userId,
    });
  } catch (error) {
    authLogger.error("Failed to delete user and related data", error, {
      operation: "delete_user_and_related_data_failed",
      userId,
    });
    throw error;
  }
}

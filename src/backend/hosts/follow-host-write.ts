import { applyFolderAccessRules } from "../rbac/folder-access-inheritance.js";
import { sshLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";

/**
 * Shares that follow a host have to follow a write of it too: the standing
 * shares of the folder it is in, and the login copies its recipients use.
 * `from` is the folder the host was in before. A failure here never fails the
 * write.
 */
export async function followHostWrite(
  ownerId: string,
  hostId: number,
  folder: string | null | undefined,
  { isNew = false, from }: { isNew?: boolean; from?: string | null } = {},
): Promise<void> {
  try {
    await applyFolderAccessRules(hostId, ownerId, folder, from);
  } catch (error) {
    sshLogger.warn("Failed to give a host its folder's shares", {
      operation: "host_write_folder_access",
      hostId,
      error: getErrorMessage(error),
    });
  }
  // A new host has no shares but the ones it just got.
  if (isNew) return;
  try {
    const { SharedHostSecretsManager } =
      await import("../rbac/shared-host-secrets-manager.js");
    await SharedHostSecretsManager.getInstance().resyncHost(hostId);
  } catch (error) {
    sshLogger.warn("Failed to resync shared host secrets after a write", {
      operation: "host_write_resync",
      hostId,
      error: getErrorMessage(error),
    });
  }
}

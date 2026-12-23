import {
  createCurrentHostFolderRepository,
  createCurrentRbacAccessRepository,
  createCurrentRepositoryContext,
  createCurrentSshCredentialUsageRepository,
  createCurrentTrashRepository,
} from "../database/repositories/factory.js";
import { DatabaseSaveTrigger } from "../database/database-save-trigger.js";
import { sshLogger } from "../logging/logger.js";
import { recentActivity } from "../plugins/activity-provider.js";
import { pluginEvents, TOPICS } from "../plugins/events.js";
import { deleteRow, selectRows } from "../trash/raw-rows.js";
import { FOLDERS } from "../trash/snapshot.js";
import {
  folderToTrash,
  moveToTrash,
  type DeleteOptions,
} from "../trash/trash.js";

/**
 * Deletes a folder, its subfolders and every host in them, as one item in the
 * trash unless the options say otherwise.
 */
export async function deleteFolderWithHosts(
  userId: string,
  folderName: string,
  options: DeleteOptions = {},
): Promise<{ deletedCount: number; trashId: number | null }> {
  const folders = createCurrentHostFolderRepository();
  const hosts = await folders.listHostsInFolder(userId, folderName);
  const hostIds = hosts.map((host) => host.id);

  const trashId = await folderToTrash(userId, folderName, options);
  try {
    await moveToTrash(userId, "host", hostIds, {
      ...options,
      parentId: trashId ?? undefined,
    });
    if (hostIds.length > 0) {
      // Plugin rows tied to a host cascade on their refHost() foreign keys.
      await createCurrentSshCredentialUsageRepository().deleteByHostIds(
        hostIds,
      );
      await recentActivity.deleteByHostIds(hostIds);
      await createCurrentRbacAccessRepository().deleteHostAccessForHosts(
        hostIds,
      );
    }
    await folders.deleteHostsAndFolderRecords(userId, folderName);
  } catch (error) {
    if (trashId !== null)
      await createCurrentTrashRepository().remove([trashId]);
    throw error;
  }

  try {
    for (const hostId of hostIds) {
      pluginEvents.emit(TOPICS.hostDeleted, { hostId, userId });
    }
  } catch (err) {
    sshLogger.warn("Failed to publish host deletion events", {
      operation: "folder_hosts_delete",
      folderName,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return { deletedCount: hosts.length, trashId };
}

/** Deletes one folder's own row, as a sync does: its hosts come separately. */
export async function deleteFolderRow(
  userId: string,
  folderName: string,
  options: DeleteOptions = {},
): Promise<void> {
  const context = createCurrentRepositoryContext();
  const row = (await selectRows(context, FOLDERS, "user_id", [userId])).find(
    (folder) => folder.name === folderName,
  );
  if (!row) return;
  const trashId = await folderToTrash(userId, folderName, {
    ...options,
    rowOnly: true,
  });
  try {
    await deleteRow(context, FOLDERS, row.id);
  } catch (error) {
    if (trashId !== null)
      await createCurrentTrashRepository().remove([trashId]);
    throw error;
  }
  await DatabaseSaveTrigger.triggerSave("folder_delete");
}

import {
  createCurrentFolderAccessRepository,
  createCurrentHostFolderRepository,
  createCurrentRbacAccessRepository,
} from "../database/repositories/factory.js";
import {
  renamedFolder,
  type FolderAccessRecord,
} from "../database/repositories/folder-access-repository.js";
import { databaseLogger } from "../logging/logger.js";
import { SharedHostSecretsManager } from "./shared-host-secrets-manager.js";

async function rulesFor(
  ownerId: string,
  folder: string | null | undefined,
): Promise<FolderAccessRecord[]> {
  if (!folder) return [];
  return createCurrentFolderAccessRepository().listApplicable(ownerId, folder);
}

/** One rule per person or role: the one on the closest folder counts. */
function closestRules(
  rules: FolderAccessRecord[],
  ownerId: string,
): FolderAccessRecord[] {
  const byTarget = new Map<string, FolderAccessRecord>();
  // Every rule sits on a folder of one path, so longer means closer.
  for (const rule of [...rules].sort(
    (a, b) => a.folder.length - b.folder.length,
  )) {
    if (rule.userId === ownerId) continue;
    byTarget.set(`${rule.userId ?? ""}:${rule.roleId ?? ""}`, rule);
  }
  return [...byTarget.values()];
}

async function giveRules(
  hostId: number,
  ownerId: string,
  rules: FolderAccessRecord[],
): Promise<number> {
  const accessRepository = createCurrentRbacAccessRepository();
  const secrets = SharedHostSecretsManager.getInstance();
  let applied = 0;
  for (const rule of rules) {
    try {
      const grant = await accessRepository.upsertHostAccess({
        hostId,
        grantedBy: rule.grantedBy,
        permissionLevel: rule.permissionLevel,
        expiresAt: rule.expiresAt,
        ...(rule.userId
          ? { targetType: "user" as const, targetUserId: rule.userId }
          : { targetType: "role" as const, targetRoleId: rule.roleId! }),
      });
      if (rule.userId) {
        await secrets.snapshotForUser(grant.id, hostId, rule.userId, ownerId);
      } else if (rule.roleId) {
        await secrets.snapshotForRole(grant.id, hostId, rule.roleId, ownerId);
      }
      applied++;
    } catch (error) {
      databaseLogger.warn("Failed to apply folder access rule to host", {
        operation: "folder_access_apply",
        hostId,
        ruleId: rule.id,
        error,
      });
    }
  }
  return applied;
}

/**
 * Gives a host every standing share on its folder (and ancestor folders):
 * called when a host is created in, or moved into, a folder. Grants already
 * present on the host are updated to the rule's level, like re-sharing.
 *
 * `from` is the folder the host was in. A share it had there already is not
 * given again, so access taken away from one host stays away.
 */
export async function applyFolderAccessRules(
  hostId: number,
  ownerId: string,
  folder: string | null | undefined,
  from?: string | null,
): Promise<number> {
  if (!folder || folder === from) return 0;
  const rules = await rulesFor(ownerId, folder);
  if (rules.length === 0) return 0;
  const had = new Set((await rulesFor(ownerId, from)).map((rule) => rule.id));
  return giveRules(
    hostId,
    ownerId,
    closestRules(rules, ownerId).filter((rule) => !had.has(rule.id)),
  );
}

/**
 * Renames a folder. Its shares go along, and its hosts get the shares of the
 * folders it is in now.
 */
export async function renameFolderWithShares(
  ownerId: string,
  oldName: string,
  newName: string,
): Promise<{ updatedHosts: number; updatedCredentials: number }> {
  const folders = createCurrentHostFolderRepository();
  const byFolder = new Map<string, { hostIds: number[]; had: Set<number> }>();
  for (const host of await folders.listHostsInFolder(ownerId, oldName)) {
    const folder = host.folder ?? "";
    let entry = byFolder.get(folder);
    if (!entry) {
      const rules = await rulesFor(ownerId, folder);
      entry = { hostIds: [], had: new Set(rules.map((rule) => rule.id)) };
      byFolder.set(folder, entry);
    }
    entry.hostIds.push(host.id);
  }

  const result = await folders.renameFolder(ownerId, oldName, newName);
  await createCurrentFolderAccessRepository().renameFolder(
    ownerId,
    oldName,
    newName,
  );

  for (const [folder, { hostIds, had }] of byFolder) {
    const rules = await rulesFor(
      ownerId,
      renamedFolder(folder, oldName, newName),
    );
    const gained = closestRules(rules, ownerId).filter(
      (rule) => !had.has(rule.id),
    );
    if (gained.length === 0) continue;
    for (const hostId of hostIds) await giveRules(hostId, ownerId, gained);
  }
  return result;
}

import type { Request, Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  createCurrentFolderAccessRepository,
  createCurrentHostFolderRepository,
  createCurrentRbacAccessRepository,
} from "../../database/repositories/factory.js";
import {
  assertHostsUnlocked,
  hostLock,
  sendHostLocked,
} from "../../hosts/locks.js";
import { databaseLogger } from "../../logging/logger.js";
import { auditChange } from "../audit-change.js";
import { grantHostShares } from "../host-share-grants.js";
import { SHARE_PERMISSION_LEVELS } from "../permission-manager.js";
import {
  canManageHostSharing,
  expiryFromDuration,
  grantsForFolderRule,
  isSharePermissionLevel,
  pruneHostGrants,
} from "../share-access.js";
import {
  findMissingTarget,
  parseShareTargets,
  sharedWithAll,
} from "../share-targets.js";
import { authenticateJWT, permissionManager } from "./guards.js";
import { isNonEmptyString } from "../../utils/values.js";

export function registerFolderShareRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/folder/share:
   *   post:
   *     summary: Share all hosts in a folder
   *     description: Shares every host within a folder (and its subfolders) with one or more users and/or roles at a permission level. Only hosts owned by the caller are shared; skips hosts the caller may not share.
   *     tags:
   *       - RBAC
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [folder, targets]
   *             properties:
   *               folder:
   *                 type: string
   *               targets:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     type:
   *                       type: string
   *                       enum: [user, role]
   *                     id:
   *                       oneOf:
   *                         - type: string
   *                         - type: integer
   *               permissionLevel:
   *                 type: string
   *                 enum: [connect, view, edit, manage]
   *               durationHours:
   *                 type: number
   *     responses:
   *       200:
   *         description: Folder shared successfully.
   *       400:
   *         description: Invalid request body.
   *       500:
   *         description: Failed to share folder.
   */
  router.post(
    "/folder/share",
    authenticateJWT,
    permissionManager.requirePermission("hosts.share"),
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const { folder } = req.body ?? {};

      if (!isNonEmptyString(folder)) {
        return res.status(400).json({ error: "Folder name is required" });
      }

      try {
        const hostsInFolder =
          await createCurrentHostFolderRepository().listHostsInFolder(
            userId,
            folder,
          );
        assertHostsUnlocked(hostsInFolder.map((host) => host.id));

        const targets = parseShareTargets(req.body ?? {});
        if (!targets) {
          return res.status(400).json({
            error:
              "targets must be a non-empty array of { type: 'user'|'role', id } entries",
          });
        }

        const { durationHours, permissionLevel = "connect" } = req.body;

        if (!isSharePermissionLevel(permissionLevel)) {
          return res.status(400).json({
            error: "Invalid permission level",
            validLevels: SHARE_PERMISSION_LEVELS,
          });
        }

        const missing = await findMissingTarget(targets);
        if (missing) {
          return res.status(404).json({
            error: `Target ${missing.type} not found`,
            targetId: missing.id,
          });
        }

        const expiresAt = expiryFromDuration(durationHours);

        // Remember the share on the folder itself so hosts added later inherit it.
        const folderAccessRepository = createCurrentFolderAccessRepository();
        for (const target of targets) {
          await folderAccessRepository.upsert({
            ownerUserId: userId,
            folder,
            grantedBy: userId,
            permissionLevel,
            expiresAt,
            target:
              target.type === "user"
                ? { targetType: "user", targetUserId: target.id as string }
                : { targetType: "role", targetRoleId: target.id as number },
          });
        }
        const hostResults: Array<{
          hostId: number;
          shared: boolean;
          reason?: string;
        }> = [];

        for (const host of hostsInFolder) {
          if (targets.some((t) => t.type === "user" && t.id === host.userId)) {
            hostResults.push({
              hostId: host.id,
              shared: false,
              reason: "owner",
            });
            continue;
          }

          const sharing = await canManageHostSharing(userId, host.id);
          if (!sharing.allowed) {
            hostResults.push({
              hostId: host.id,
              shared: false,
              reason: "forbidden",
            });
            continue;
          }

          await grantHostShares({
            hostId: host.id,
            ownerId: host.userId,
            grantedBy: userId,
            targets,
            permissionLevel,
            expiresAt,
            snapshotFailedOperation: "rbac_folder_share_snapshot_failed",
          });
          await pruneHostGrants(host.id, sharedWithAll(targets));

          hostResults.push({ hostId: host.id, shared: true });
        }

        const sharedCount = hostResults.filter((r) => r.shared).length;

        await auditChange(
          req,
          "folder_share",
          { type: "folder", id: folder, name: folder },
          { targets, permissionLevel, expiresAt, hosts: sharedCount },
        );
        databaseLogger.success("Folder shared successfully", {
          operation: "rbac_folder_share_success",
          userId,
          folder,
          hostsShared: sharedCount,
          targets: targets.length,
          permissionLevel,
        });

        res.json({
          success: true,
          message: "Folder shared successfully",
          permissionLevel,
          expiresAt,
          hostsShared: sharedCount,
          hostsTotal: hostsInFolder.length,
          hostResults,
        });
      } catch (error) {
        if (sendHostLocked(res, error)) return;
        databaseLogger.error("Failed to share folder", error, {
          operation: "share_folder",
          folder,
          userId,
        });
        res.status(500).json({ error: "Failed to share folder" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/folder/access:
   *   get:
   *     summary: Standing shares on one of your folders (inherited by hosts added later)
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: query
   *         name: folder
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The result.
   */
  router.get(
    "/folder/access",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const folder = String(req.query.folder ?? "");
      if (!isNonEmptyString(folder)) {
        return res.status(400).json({ error: "folder is required" });
      }
      try {
        res.json({
          rules: await createCurrentFolderAccessRepository().listForFolder(
            (req as AuthenticatedRequest).userId,
            folder,
          ),
        });
      } catch (error) {
        databaseLogger.error("Failed to list folder access rules", error, {
          operation: "list_folder_access",
        });
        res.status(500).json({ error: "Failed to list folder access" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/folder/access/{id}:
   *   delete:
   *     summary: Stop a folder share from applying to hosts added later
   *     description: Grants already fanned out to hosts stay, unless fromHosts=true, which also removes the same user's or role's access from every host in the folder and its subfolders that the caller may manage sharing on.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: fromHosts
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: Removed. removedFromHosts counts the host grants removed.
   *       404:
   *         description: No such rule.
   */
  router.delete(
    "/folder/access/:id",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const ruleId = parseInt(String(req.params.id), 10);
      if (isNaN(ruleId)) {
        return res.status(400).json({ error: "Invalid rule ID" });
      }
      const { userId } = req as AuthenticatedRequest;
      try {
        const repository = createCurrentFolderAccessRepository();
        const rule = await repository.findById(ruleId, userId);
        if (!rule) {
          return res.status(404).json({ error: "Rule not found" });
        }
        await repository.deleteById(ruleId, userId);

        let removedFromHosts = 0;
        if (req.query.fromHosts === "true") {
          const hosts =
            await createCurrentHostFolderRepository().listHostsInFolder(
              userId,
              rule.folder,
            );
          const access = createCurrentRbacAccessRepository();
          for (const host of hosts) {
            if (hostLock(host.id)) continue;
            if (!(await canManageHostSharing(userId, host.id)).allowed)
              continue;
            let changed = false;
            const entries = await access.listHostAccess(host.id);
            for (const entry of grantsForFolderRule(entries, rule)) {
              await access.revokeHostAccess(entry.id, host.id);
              removedFromHosts++;
              changed = true;
            }
            if (changed) await pruneHostGrants(host.id, [rule]);
          }
        }
        await auditChange(
          req,
          "folder_unshare",
          { type: "folder", id: rule.folder, name: rule.folder },
          {
            ...(rule.userId
              ? { userId: rule.userId }
              : { roleId: rule.roleId }),
            hosts: removedFromHosts,
          },
        );
        res.json({ success: true, removedFromHosts });
      } catch (error) {
        databaseLogger.error("Failed to delete folder access rule", error, {
          operation: "delete_folder_access",
          ruleId,
        });
        res.status(500).json({ error: "Failed to delete folder access" });
      }
    },
  );
}

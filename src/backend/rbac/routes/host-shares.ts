import type { Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentRbacAccessRepository,
  createCurrentRoleRepository,
} from "../../database/repositories/factory.js";
import { requireUnlockedHost } from "../../hosts/locks.js";
import { databaseLogger } from "../../logging/logger.js";
import { grantHostShares } from "../host-share-grants.js";
import { SHARE_PERMISSION_LEVELS } from "../permission-manager.js";
import {
  canManageHostSharing,
  clampToGrantorExpiry,
  expiryFromDuration,
  isSharePermissionLevel,
  pruneHostGrants,
} from "../share-access.js";
import { findMissingTarget, parseShareTargets } from "../share-targets.js";
import { authenticateJWT, permissionManager } from "./guards.js";

export function registerHostShareRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/host/{id}/share:
   *   post:
   *     summary: Share a host
   *     description: Shares a host with one or more users and/or roles at a permission level (connect, view, edit, manage). SSH authentication remains private to the owner; recipients may select one of their own saved SSH credentials.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [targets]
   *             properties:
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
   *         description: Host shared successfully.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: Caller may not share this host.
   *       404:
   *         description: Target user or role not found.
   *       500:
   *         description: Failed to share host.
   */
  router.post(
    "/host/:id/share",
    authenticateJWT,
    permissionManager.requirePermission("hosts.share"),
    requireUnlockedHost,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const hostId = parseInt(id, 10);
      const userId = req.userId!;

      if (isNaN(hostId)) {
        return res.status(400).json({ error: "Invalid host ID" });
      }

      try {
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

        const sharing = await canManageHostSharing(userId, hostId);
        if (!sharing.allowed) {
          databaseLogger.warn("Permission denied", {
            operation: "rbac_permission_denied",
            userId,
            resource: "host",
            resourceId: hostId,
            action: "share",
          });
          return res.status(403).json({ error: "You may not share this host" });
        }

        const host =
          await createCurrentHostResolutionRepository().findHostUpdateState(
            hostId,
          );
        if (!host) {
          return res.status(404).json({ error: "Host not found" });
        }
        const ownerId = host.userId;

        for (const target of targets) {
          if (target.type === "user" && target.id === ownerId) {
            return res
              .status(400)
              .json({ error: "Cannot share a host with its owner" });
          }
          if (await findMissingTarget([target])) {
            return res.status(404).json({
              error: `Target ${target.type} not found`,
              targetId: target.id,
            });
          }
        }

        const expiresAt = clampToGrantorExpiry(
          expiryFromDuration(durationHours),
          sharing.expiresAt,
        );

        const results = await grantHostShares({
          hostId,
          ownerId,
          grantedBy: userId,
          targets,
          permissionLevel,
          expiresAt,
          snapshotFailedOperation: "rbac_host_share_snapshot_failed",
        });

        await pruneHostGrants(hostId);
        databaseLogger.success("Host shared successfully", {
          operation: "rbac_host_share_success",
          userId,
          hostId,
          targets: results.length,
          permissionLevel,
        });

        res.json({
          success: true,
          message: "Host shared successfully",
          permissionLevel,
          expiresAt,
          results,
        });
      } catch (error) {
        databaseLogger.error("Failed to share host", error, {
          operation: "share_host",
          hostId,
          userId,
        });
        res.status(500).json({ error: "Failed to share host" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/host/{id}/access/{accessId}:
   *   patch:
   *     summary: Update a host access grant
   *     description: Changes the permission level and/or expiry of an existing host access grant. Allowed for the host owner or recipients holding the manage level.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: accessId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               permissionLevel:
   *                 type: string
   *                 enum: [connect, view, edit, manage]
   *               durationHours:
   *                 type: number
   *                 nullable: true
   *                 description: Hours from now until the grant expires; null clears the expiry.
   *     responses:
   *       200:
   *         description: Grant updated successfully.
   *       400:
   *         description: Invalid request.
   *       403:
   *         description: Caller may not manage sharing on this host.
   *       404:
   *         description: Grant not found.
   *       500:
   *         description: Failed to update grant.
   */
  /**
   * @openapi
   * /rbac/host/{id}/access/{accessId}:
   *   patch:
   *     summary: Change a host access rule
   *     description: Updates the permission level or the expiry of one share. Requires the right to manage sharing on the host.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: accessId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               permissionLevel:
   *                 type: string
   *                 enum: [connect, view, edit, manage]
   *               durationHours:
   *                 type: number
   *                 nullable: true
   *                 description: Hours from now until the share expires. Null removes the expiry.
   *     responses:
   *       200:
   *         description: The updated rule.
   *       400:
   *         description: Invalid id or nothing to change.
   *       403:
   *         description: Not allowed to manage sharing on this host.
   *       404:
   *         description: No such rule.
   */
  router.patch(
    "/host/:id/access/:accessId",
    authenticateJWT,
    requireUnlockedHost,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const accessIdParam = Array.isArray(req.params.accessId)
        ? req.params.accessId[0]
        : req.params.accessId;
      const hostId = parseInt(id, 10);
      const accessId = parseInt(accessIdParam, 10);
      const userId = req.userId!;

      if (isNaN(hostId) || isNaN(accessId)) {
        return res.status(400).json({ error: "Invalid ID" });
      }

      try {
        const sharing = await canManageHostSharing(userId, hostId);
        if (!sharing.allowed) {
          return res
            .status(403)
            .json({ error: "You may not manage sharing on this host" });
        }

        const { permissionLevel, durationHours } = req.body ?? {};

        if (permissionLevel === undefined && durationHours === undefined) {
          return res.status(400).json({
            error:
              "At least one of permissionLevel or durationHours is required",
          });
        }

        if (
          permissionLevel !== undefined &&
          !isSharePermissionLevel(permissionLevel)
        ) {
          return res.status(400).json({
            error: "Invalid permission level",
            validLevels: SHARE_PERMISSION_LEVELS,
          });
        }

        const rbacAccessRepository = createCurrentRbacAccessRepository();
        const grant = await rbacAccessRepository.findHostAccessById(
          accessId,
          hostId,
        );
        if (!grant) {
          return res.status(404).json({ error: "Access grant not found" });
        }

        const update: { permissionLevel?: string; expiresAt?: string | null } =
          {};
        if (permissionLevel !== undefined) {
          update.permissionLevel = permissionLevel;
        }
        if (durationHours !== undefined) {
          update.expiresAt = clampToGrantorExpiry(
            durationHours === null ? null : expiryFromDuration(durationHours),
            sharing.expiresAt,
          );
        }

        await rbacAccessRepository.updateHostAccessGrant(
          accessId,
          hostId,
          update,
        );
        await pruneHostGrants(hostId);

        databaseLogger.info("Host access grant updated", {
          operation: "rbac_host_access_update",
          userId,
          hostId,
          accessId,
          permissionLevel,
        });

        res.json({
          success: true,
          message: "Access updated",
          expiresAt: update.expiresAt ?? grant.expiresAt,
        });
      } catch (error) {
        databaseLogger.error("Failed to update host access", error, {
          operation: "update_host_access",
          hostId,
          accessId,
          userId,
        });
        res.status(500).json({ error: "Failed to update access" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/host/{id}/access/{accessId}:
   *   delete:
   *     summary: Revoke host access
   *     description: Revokes a user's or role's access to a host.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: accessId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Access revoked successfully.
   *       400:
   *         description: Invalid ID.
   *       403:
   *         description: Caller may not manage sharing on this host.
   *       500:
   *         description: Failed to revoke access.
   */
  router.delete(
    "/host/:id/access/:accessId",
    authenticateJWT,
    requireUnlockedHost,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const accessIdParam = Array.isArray(req.params.accessId)
        ? req.params.accessId[0]
        : req.params.accessId;
      const hostId = parseInt(id, 10);
      const accessId = parseInt(accessIdParam, 10);
      const userId = req.userId!;

      if (isNaN(hostId) || isNaN(accessId)) {
        return res.status(400).json({ error: "Invalid ID" });
      }

      try {
        const sharing = await canManageHostSharing(userId, hostId);
        if (!sharing.allowed) {
          return res
            .status(403)
            .json({ error: "You may not manage sharing on this host" });
        }

        await createCurrentRbacAccessRepository().revokeHostAccess(
          accessId,
          hostId,
        );
        await pruneHostGrants(hostId);
        databaseLogger.info("Permission revoked", {
          operation: "rbac_permission_revoke",
          adminId: userId,
          hostId,
          accessId,
        });

        res.json({ success: true, message: "Access revoked" });
      } catch (error) {
        databaseLogger.error("Failed to revoke host access", error, {
          operation: "revoke_host_access",
          hostId,
          accessId,
          userId,
        });
        res.status(500).json({ error: "Failed to revoke access" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/host/{id}/access:
   *   get:
   *     summary: Get host access list
   *     description: Retrieves the list of users and roles that have access to a host.
   *     tags:
   *       - RBAC
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The access list for the host, including each grant's permission level.
   *       400:
   *         description: Invalid host ID.
   *       403:
   *         description: Caller may not manage sharing on this host.
   *       500:
   *         description: Failed to get access list.
   */
  router.get(
    "/host/:id/access",
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response) => {
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const hostId = parseInt(id, 10);
      const userId = req.userId!;

      if (isNaN(hostId)) {
        return res.status(400).json({ error: "Invalid host ID" });
      }

      try {
        const sharing = await canManageHostSharing(userId, hostId);
        if (!sharing.allowed) {
          return res
            .status(403)
            .json({ error: "You may not manage sharing on this host" });
        }

        const accessList =
          await createCurrentRbacAccessRepository().listHostAccess(hostId);

        res.json({ accessList, isOwner: sharing.isOwner });
      } catch (error) {
        databaseLogger.error("Failed to get host access list", error, {
          operation: "get_host_access_list",
          hostId,
          userId,
        });
        res.status(500).json({ error: "Failed to get access list" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/shared-hosts:
   *   get:
   *     summary: Get shared hosts
   *     description: Retrieves the list of hosts that have been shared with the authenticated user.
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: A list of shared hosts.
   *       500:
   *         description: Failed to get shared hosts.
   */
  router.get(
    "/shared-hosts",
    authenticateJWT,
    async (req: AuthenticatedRequest, res: Response) => {
      const userId = req.userId!;

      try {
        const roleIds =
          await createCurrentRoleRepository().listUserRoleIds(userId);
        const sharedHosts =
          await createCurrentRbacAccessRepository().listSharedHosts(
            userId,
            roleIds,
          );

        res.json({ sharedHosts });
      } catch (error) {
        databaseLogger.error("Failed to get shared hosts", error, {
          operation: "get_shared_hosts",
          userId,
        });
        res.status(500).json({ error: "Failed to get shared hosts" });
      }
    },
  );
}

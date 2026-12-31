import { reorderHandler } from "../../http/reorder.js";
import {
  credentialStorageAllowed,
  sendCredentialStorageOff,
  storedSecretFields,
} from "../credential-storage.js";

import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, RequestHandler, Response, Router } from "express";
import { sshLogger } from "../../logging/logger.js";
import { createCurrentHostRepository } from "../../database/repositories/factory.js";
import { applyBulkUpdate, readBulkUpdate } from "../bulk-update.js";
import { sendHostLocked } from "../locks.js";

import {
  applyBulkEdit,
  BulkEditInputError,
  readBulkChanges,
  readBulkHostIds,
} from "../bulk-edit.js";
import { getRequestMeta } from "../../audit/audit-logger.js";
import { notifyStatsHostUpdated } from "./host-request.js";

export function registerHostBulkRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
  requireEditPermission: RequestHandler,
  requireDataAccess: RequestHandler,
): void {
  /**
   * @openapi
   * /host/bulk-import:
   *   post:
   *     summary: Bulk import SSH hosts
   *     description: Bulk imports multiple SSH hosts.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hosts:
   *                 type: array
   *                 items:
   *                   type: object
   *     responses:
   *       200:
   *         description: Import completed.
   *       400:
   *         description: Invalid request body.
   */

  /**
   * @swagger
   * /host/bulk-update:
   *   patch:
   *     summary: Bulk update partial fields on multiple SSH hosts
   *     tags: [SSH]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostIds:
   *                 type: array
   *                 items:
   *                   type: number
   *               updates:
   *                 type: object
   *                 description: Partial fields to apply. Setting folder clears parentHostId and vice versa, since a host is either in a folder or nested under a parent host.
   *                 properties:
   *                   folder:
   *                     type: string
   *                   parentHostId:
   *                     type: integer
   *                     nullable: true
   *                   statusCheckEnabled:
   *                     type: boolean
   *                   color:
   *                     type: string
   *                     nullable: true
   *                     description: A hex tag color like "#ef4444", or null for none.
   *                   pin:
   *                     type: boolean
   *                   addTags:
   *                     type: array
   *                     description: Tags to add to each host. Tags a host already has are kept once.
   *                     items:
   *                       type: string
   *                   pluginEnable:
   *                     type: object
   *                     description: Plugin id to on or off, for each plugin that declares a host enable switch.
   *                     additionalProperties:
   *                       type: boolean
   *                   resetDefaults:
   *                     type: object
   *                     description: Hands keys back to the host defaults. `all`, or `namespaces` ("core" or a plugin id), or `keys` as "namespace.key".
   *                     properties:
   *                       all:
   *                         type: boolean
   *                       namespaces:
   *                         type: array
   *                         items:
   *                           type: string
   *                       keys:
   *                         type: array
   *                         items:
   *                           type: string
   *     responses:
   *       200:
   *         description: Bulk update completed.
   *       400:
   *         description: Invalid request body.
   *       404:
   *         description: None of the hosts can be changed by the caller.
   */
  router.patch(
    "/bulk-update",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        const update = readBulkUpdate(req.body);
        if (
          !credentialStorageAllowed() &&
          storedSecretFields("ssh_data", update.updates).length > 0
        ) {
          return sendCredentialStorageOff(res);
        }
        const result = await applyBulkUpdate(
          userId,
          update,
          getRequestMeta(req),
        );
        if (!result) {
          return res.status(404).json({ error: "No matching hosts found" });
        }
        return res.json(result);
      } catch (error) {
        if (error instanceof BulkEditInputError) {
          return res.status(error.status).json({ error: error.message });
        }
        if (sendHostLocked(res, error)) return;
        sshLogger.error("Failed to bulk update hosts:", error);
        return res.status(500).json({ error: "Failed to bulk update hosts" });
      }
    },
  );

  /**
   * @openapi
   * /host/bulk-edit:
   *   post:
   *     summary: Change the same settings on many hosts
   *     description: Each host is saved like a single edit, so locks, access and host defaults apply, and the answer says per host whether it worked. A key left out of changes keeps what each host has. Changing sign in settings needs ownership of the host.
   *     tags: [SSH]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [hostIds, changes]
   *             properties:
   *               hostIds:
   *                 type: array
   *                 maxItems: 1000
   *                 items:
   *                   type: integer
   *               changes:
   *                 type: object
   *                 properties:
   *                   credentialId:
   *                     type: integer
   *                   username:
   *                     type: string
   *                   port:
   *                     type: integer
   *                   jumpHosts:
   *                     type: array
   *                     items:
   *                       type: object
   *                       properties:
   *                         hostId:
   *                           type: integer
   *                   keepaliveInterval:
   *                     type: integer
   *                   keepaliveCountMax:
   *                     type: integer
   *                   allowLegacyAlgorithms:
   *                     type: boolean
   *                   agentForwarding:
   *                     type: boolean
   *                   forceKeyboardInteractive:
   *                     type: boolean
   *                   statusCheckEnabled:
   *                     type: boolean
   *                   careful:
   *                     type: boolean
   *                     description: Marks a host to be careful with. The apps show it and ask before risky actions. It is not a permission.
   *                   statusCheckInterval:
   *                     type: integer
   *                     nullable: true
   *                   pluginSettings:
   *                     type: object
   *                     description: Plugin id to host setting values, such as the terminal theme and font size.
   *                     additionalProperties:
   *                       type: object
   *     responses:
   *       200:
   *         description: A result for each host, with updated and failed counts.
   *       400:
   *         description: Invalid request body.
   *       403:
   *         description: A referenced credential, jump host or setting is not available.
   */
  router.post(
    "/bulk-edit",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        const results = await applyBulkEdit({
          userId,
          hostIds: readBulkHostIds(req.body?.hostIds),
          changes: readBulkChanges(req.body?.changes),
          requestMeta: getRequestMeta(req),
        });
        const saved = results.filter((result) => result.ok);
        res.json({
          results,
          updated: saved.length,
          failed: results.length - saved.length,
        });
        for (const { hostId } of saved) {
          notifyStatsHostUpdated(hostId, userId, "host_bulk_edit");
        }
      } catch (error) {
        if (error instanceof BulkEditInputError) {
          return res.status(error.status).json({ error: error.message });
        }
        sshLogger.error("Failed to bulk edit hosts:", error);
        res.status(500).json({ error: "Failed to edit the hosts" });
      }
    },
  );

  /**
   * @openapi
   * /host/reorder:
   *   put:
   *     summary: Reorder hosts
   *     description: Sets a manual sortOrder for multiple hosts within the same folder, used by drag-to-reorder in the sidebar's manual sort mode.
   *     tags:
   *       - SSH
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               positions:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     id:
   *                       type: integer
   *                     sortOrder:
   *                       type: integer
   *     responses:
   *       200:
   *         description: Hosts reordered successfully.
   *       400:
   *         description: Invalid positions array.
   *       500:
   *         description: Failed to reorder hosts.
   */
  router.put(
    "/reorder",
    authenticateJWT,
    requireEditPermission,
    requireDataAccess,
    reorderHandler("hosts", sshLogger, (userId, positions) =>
      createCurrentHostRepository().reorderForUser(userId, positions),
    ),
  );
}

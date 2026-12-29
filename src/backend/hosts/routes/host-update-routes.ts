import type { Request, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { sshLogger, databaseLogger } from "../../logging/logger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import {
  createCurrentHostResolutionRepository,
  createCurrentHostRepository,
} from "../../database/repositories/factory.js";
import {
  logAudit,
  getAuditUsername,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import {
  CredentialStorageError,
  sendCredentialStorageOff,
} from "../credential-storage.js";
import {
  changedFields,
  editConflict,
  hostEditVersion,
  withEditLock,
} from "../../edits/edit-version.js";
import { readHostForUser } from "../host-reads.js";
import { readDeleteMode } from "../../trash/routes.js";
import { deleteOwnedHost } from "../delete-host.js";
import {
  isOptionalAuthType,
  isOptionalBoolean,
  isValidPort,
  stripSensitiveFields,
} from "../host-normalizers.js";
import { isNonEmptyString } from "../../utils/values.js";
import { validateParentHostId } from "../host-parent-validation.js";
import { editedHostColumns } from "../host-columns.js";
import { saveHostEdit } from "../host-update.js";
import { requireUnlockedHost } from "../locks.js";
import {
  readProtocolAuthPayload,
  withProtocolAuth,
} from "../protocol-auth/protocol-auth.js";
import {
  hostWriteHasSecret,
  notifyStatsHostUpdated,
  readHostBody,
  upload,
  type HostRouteDeps,
} from "./host-request.js";

const permissionManager = PermissionManager.getInstance();

export function registerHostUpdateRoutes(
  router: Router,
  { authenticateJWT, requireDataAccess, hostGuards }: HostRouteDeps,
) {
  /**
   * @openapi
   * /host/db/host/{id}:
   *   put:
   *     summary: Update SSH host
   *     description: Updates an existing SSH host configuration. Send editVersion from GET /host/db/host/{id} to be told when someone else saved the host in between.
   *     tags:
   *       - SSH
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
   *             properties:
   *               careful:
   *                 type: boolean
   *                 description: Marks a host to be careful with. The apps show it and ask before risky actions. It is not a permission. Left out, the host keeps its mark.
   *     responses:
   *       200:
   *         description: Host updated successfully.
   *       400:
   *         description: Invalid SSH data.
   *       403:
   *         description: Access denied.
   *       404:
   *         description: Host not found.
   *       409:
   *         description: The host changed since editVersion was read. The answer has code EDIT_CONFLICT, the changed field names and the current host. Secrets are only named.
   *       500:
   *         description: Failed to update SSH data.
   */
  router.put(
    "/db/host/:id",
    authenticateJWT,
    hostGuards.edit,
    requireDataAccess,
    requireUnlockedHost,
    upload.single("key"),
    async (req: Request, res: Response) => {
      const hostId = String(req.params.id);
      const userId = (req as AuthenticatedRequest).userId;
      const body = readHostBody(req, {
        operation: "host_update",
        hostId: parseInt(hostId),
        userId,
      });
      if ("error" in body) {
        return res.status(400).json({ error: body.error });
      }
      const { hostData } = body;
      if (hostWriteHasSecret(hostData)) return sendCredentialStorageOff(res);

      const {
        name,
        parentHostId,
        ip,
        port,
        authMethod,
        authType,
        shareSshAuth,
        enableSsh,
      } = hostData;
      const protocolAuthPatch = readProtocolAuthPayload(hostData);
      databaseLogger.info("Updating SSH host", {
        operation: "host_update",
        userId,
        hostId: parseInt(hostId),
        changes: Object.keys(hostData),
      });

      if (
        !isNonEmptyString(userId) ||
        !isNonEmptyString(ip) ||
        !isValidPort(port) ||
        !isOptionalBoolean(shareSshAuth) ||
        !isOptionalBoolean(enableSsh) ||
        !isOptionalAuthType(authType) ||
        !isOptionalAuthType(authMethod) ||
        !hostId
      ) {
        sshLogger.warn("Invalid SSH data input validation failed for update", {
          operation: "host_update",
          hostId: parseInt(hostId),
          userId,
          hasIp: !!ip,
          port,
          isValidPort: isValidPort(port),
        });
        return res.status(400).json({ error: "Invalid SSH data" });
      }

      let validatedParentHostId: number | null | undefined = undefined;
      if (parentHostId !== undefined) {
        if (parentHostId === null) {
          validatedParentHostId = null;
        } else {
          const numericParentHostId = Number(parentHostId);
          if (!Number.isInteger(numericParentHostId)) {
            return res.status(400).json({ error: "Invalid parent host" });
          }
          const parentError = await validateParentHostId(
            userId,
            [Number(hostId)],
            numericParentHostId,
          );
          if (parentError) {
            return res.status(400).json({ error: parentError });
          }
          validatedParentHostId = numericParentHostId;
        }
      }

      const built = editedHostColumns(
        userId,
        hostId,
        hostData,
        validatedParentHostId,
        protocolAuthPatch,
      );
      if ("error" in built) {
        return res.status(400).json({ error: built.error });
      }

      try {
        const saved = await withEditLock(`host:${hostId}`, async () => {
          const changed =
            hostData.editVersion === undefined
              ? null
              : changedFields(
                  hostData.editVersion,
                  await hostEditVersion(Number(hostId)),
                );
          if (changed) return { changed };
          return saveHostEdit({
            userId,
            hostId,
            hostData,
            columns: built.columns,
            protocolAuthPatch,
            requestMeta: getRequestMeta(req),
          });
        });
        if ("changed" in saved) {
          const current = await readHostForUser(userId, hostId);
          if (!current)
            return res.status(404).json({ error: "Host not found" });
          return res.status(409).json(editConflict(saved.changed, current));
        }
        if ("error" in saved) {
          return res.status(saved.status).json({ error: saved.error });
        }

        res.json({
          ...(await withProtocolAuth(stripSensitiveFields(saved.host))),
          editVersion: await hostEditVersion(Number(hostId)),
        });
        notifyStatsHostUpdated(parseInt(hostId), userId, "host_update");
      } catch (err) {
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        sshLogger.error("Failed to update SSH host in database", err, {
          operation: "host_update",
          hostId: parseInt(hostId),
          userId,
          name,
          ip,
          port,
          authType: built.authType,
        });
        res.status(500).json({ error: "Failed to update SSH data" });
      }
    },
  );

  /**
   * @openapi
   * /host/db/host/{id}/notes:
   *   patch:
   *     summary: Save this host's notes
   *     tags: [SSH]
   *     parameters:
   *       - { in: path, name: id, required: true, schema: { type: integer } }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [notes]
   *             properties:
   *               notes: { type: string }
   *               base: { type: string, description: The notes the edit started from. A save over other notes then gets a 409. }
   *     responses:
   *       204: { description: Notes saved }
   *       400: { description: Invalid notes }
   *       403: { description: Access denied }
   *       404: { description: Host not found }
   *       409: { description: The notes are not the ones in base any more. The answer carries the current ones. }
   */
  router.patch(
    "/db/host/:id/notes",
    authenticateJWT,
    hostGuards.edit,
    requireDataAccess,
    requireUnlockedHost,
    async (req: Request, res: Response) => {
      const hostId = Number(req.params.id);
      const userId = (req as AuthenticatedRequest).userId;
      if (
        !Number.isSafeInteger(hostId) ||
        hostId <= 0 ||
        typeof req.body?.notes !== "string"
      ) {
        return res.status(400).json({ error: "Invalid host notes" });
      }
      try {
        const access = await permissionManager.canAccessHost(
          userId,
          hostId,
          "edit",
        );
        if (!access.hasAccess)
          return res.status(403).json({ error: "Access denied" });
        const owner =
          await createCurrentHostResolutionRepository().findHostOwnerId(hostId);
        if (!owner) return res.sendStatus(404);
        const { base } = req.body;
        const other = await withEditLock(`host:${hostId}`, async () => {
          if (typeof base === "string") {
            const stored =
              (
                await createCurrentHostResolutionRepository().findHostById(
                  hostId,
                  owner,
                )
              )?.notes ?? "";
            if (stored !== base && stored !== req.body.notes) return { stored };
          }
          await createCurrentHostRepository().updateManyForUser(
            owner,
            [hostId],
            { notes: req.body.notes || null },
          );
          return null;
        });
        if (other) {
          return res
            .status(409)
            .json(editConflict(["notes"], { notes: other.stored }));
        }
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "update_host",
          resourceType: "host",
          resourceId: String(hostId),
          ...getRequestMeta(req),
          success: true,
        });
        return res.sendStatus(204);
      } catch {
        return res.status(500).json({ error: "Failed to save host notes" });
      }
    },
  );

  /**
   * @openapi
   * /host/db/host/{id}:
   *   delete:
   *     summary: Delete SSH host
   *     description: Deletes an SSH host by its ID.
   *     tags:
   *       - SSH
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *       - in: query
   *         name: forGood
   *         description: Skips the trash.
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: SSH host deleted. trashId names it in the trash, null when it is gone for good.
   *       400:
   *         description: Invalid userId or id.
   *       404:
   *         description: SSH host not found.
   *       500:
   *         description: Failed to delete SSH host.
   */
  router.delete(
    "/db/host/:id",
    authenticateJWT,
    hostGuards.delete,
    requireDataAccess,
    requireUnlockedHost,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const hostId = String(req.params.id);

      if (!isNonEmptyString(userId) || !hostId) {
        sshLogger.warn("Invalid userId or hostId for SSH host delete", {
          operation: "host_delete",
          hostId: parseInt(hostId),
          userId,
        });
        return res.status(400).json({ error: "Invalid userId or id" });
      }
      databaseLogger.info("Deleting SSH host", {
        operation: "host_delete",
        userId,
        hostId: parseInt(hostId),
      });
      try {
        const deleted = await deleteOwnedHost(userId, Number(hostId), {
          mode: readDeleteMode(req),
        });

        if (!deleted) {
          sshLogger.warn("SSH host not found for deletion", {
            operation: "host_delete",
            hostId: parseInt(hostId),
            userId,
          });
          return res.status(404).json({ error: "SSH host not found" });
        }

        databaseLogger.success("SSH host deleted", {
          operation: "host_delete_success",
          userId,
          hostId: parseInt(hostId),
        });

        const { ipAddress: dhIp, userAgent: dhUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "delete_host",
          resourceType: "host",
          resourceId: hostId,
          resourceName: deleted.name,
          details: JSON.stringify({ forGood: !deleted.trashId }),
          ipAddress: dhIp,
          userAgent: dhUa,
          success: true,
        });

        res.json({ message: "SSH host deleted", trashId: deleted.trashId });
      } catch (err) {
        sshLogger.error("Failed to delete SSH host from database", err, {
          operation: "host_delete",
          hostId: parseInt(hostId),
          userId,
        });
        res.status(500).json({ error: "Failed to delete SSH host" });
      }
    },
  );
}

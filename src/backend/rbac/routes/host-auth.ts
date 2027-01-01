import type { Request, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { createCurrentSharedFolderAuthOverrideRepository } from "../../database/repositories/factory.js";
import { isAuthOverrideProtocol } from "../../hosts/protocol-auth/registry.js";
import { findUsableCredential } from "../../hosts/usable-credential.js";
import { databaseLogger } from "../../logging/logger.js";
import {
  SharedHostAuthOverrideService,
  SharedHostAuthOverrideServiceError,
} from "../shared-host-auth-override-service.js";
import { authenticateJWT, requireDataAccess } from "./guards.js";

const sharedHostAuthOverrideService =
  SharedHostAuthOverrideService.getInstance();

/** A folder path as hosts store it ("Parent / Child"), or null. */
function folderParam(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const folder = value
    .split(" / ")
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" / ");
  return folder && folder.length <= 255 ? folder : null;
}

export function registerSharedHostAuthRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/host-access/{hostId}/auth/{protocol}:
   *   put:
   *     parameters:
   *       - in: path
   *         name: protocol
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     summary: Set personal authentication for a shared host protocol
   *     description: Selects one of the authenticated recipient's own credentials, or clears the selection with null. The protocol is "ssh" or one a plugin declares.
   *     tags: [RBAC]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [credentialId]
   *             properties:
   *               credentialId:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Done.
   *       400:
   *         description: Invalid host, protocol or credential id.
   */
  router.put(
    "/host-access/:hostId/auth/:protocol",
    authenticateJWT,
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        const userId = (req as AuthenticatedRequest).userId;
        const hostId = Number.parseInt(String(req.params.hostId), 10);
        const protocol = req.params.protocol;
        const { credentialId } = req.body;

        if (!Number.isInteger(hostId) || hostId <= 0) {
          return res.status(400).json({ error: "Invalid host ID" });
        }
        if (!isAuthOverrideProtocol(protocol)) {
          return res
            .status(400)
            .json({ error: "Invalid authentication protocol" });
        }

        if (
          credentialId !== null &&
          (!Number.isInteger(credentialId) || credentialId <= 0)
        ) {
          return res.status(400).json({
            error: "credentialId must be a positive integer or null",
          });
        }

        const { ipAddress, userAgent } = getRequestMeta(req);
        await sharedHostAuthOverrideService.setCredentialId(
          hostId,
          userId,
          protocol,
          credentialId,
          { ipAddress, userAgent },
        );
        res.json({ success: true, protocol, credentialId });
      } catch (error) {
        if (error instanceof SharedHostAuthOverrideServiceError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        databaseLogger.error("Failed to set override credential", error);
        res.status(500).json({ error: "Failed to update credential" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/host-access/{hostId}/auth/{protocol}:
   *   get:
   *     parameters:
   *       - in: path
   *         name: protocol
   *         required: true
   *         schema:
   *           type: string
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     summary: Get the current recipient's shared-host protocol authentication override
   *     tags: [RBAC]
   *     responses:
   *       200:
   *         description: The result.
   */
  router.get(
    "/host-access/:hostId/auth/:protocol",
    authenticateJWT,
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        const userId = (req as AuthenticatedRequest).userId;
        const hostId = Number.parseInt(String(req.params.hostId), 10);
        const protocol = req.params.protocol;

        if (!Number.isInteger(hostId) || hostId <= 0) {
          return res.status(400).json({ error: "Invalid host ID" });
        }
        if (!isAuthOverrideProtocol(protocol)) {
          return res
            .status(400)
            .json({ error: "Invalid authentication protocol" });
        }

        const credentialId =
          await sharedHostAuthOverrideService.getCredentialId(
            hostId,
            userId,
            protocol,
          );
        res.json({ protocol, credentialId });
      } catch (error) {
        if (error instanceof SharedHostAuthOverrideServiceError) {
          return res.status(error.statusCode).json({ error: error.message });
        }
        databaseLogger.error("Failed to get override credential", error);
        res.status(500).json({ error: "Failed to fetch credential" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/folder-auth/{protocol}:
   *   get:
   *     summary: Get the current user's personal login for shared hosts in a folder
   *     tags: [RBAC]
   *     parameters:
   *       - in: path
   *         name: protocol
   *         required: true
   *         schema: { type: string }
   *       - in: query
   *         name: folder
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200:
   *         description: The folder, protocol and credential id, or null when none is set.
   *       400:
   *         description: Invalid folder or protocol.
   */
  router.get(
    "/folder-auth/:protocol",
    authenticateJWT,
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        const userId = (req as AuthenticatedRequest).userId;
        const protocol = req.params.protocol;
        const folder = folderParam(req.query.folder);
        if (!folder) return res.status(400).json({ error: "Invalid folder" });
        if (!isAuthOverrideProtocol(protocol)) {
          return res
            .status(400)
            .json({ error: "Invalid authentication protocol" });
        }
        const credentialId =
          await createCurrentSharedFolderAuthOverrideRepository().findCredentialId(
            userId,
            folder,
            protocol,
          );
        res.json({ folder, protocol, credentialId });
      } catch (error) {
        databaseLogger.error("Failed to get folder login", error);
        res.status(500).json({ error: "Failed to fetch credential" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/folder-auth/{protocol}:
   *   put:
   *     summary: Set the current user's personal login for shared hosts in a folder
   *     description: >
   *       Used for every host shared with the user in this folder and its
   *       subfolders that has no personal login of its own. credentialId null
   *       clears it.
   *     tags: [RBAC]
   *     parameters:
   *       - in: path
   *         name: protocol
   *         required: true
   *         schema: { type: string }
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [folder, credentialId]
   *             properties:
   *               folder: { type: string }
   *               credentialId: { type: integer, nullable: true }
   *     responses:
   *       200:
   *         description: Saved.
   *       400:
   *         description: Invalid folder, protocol or credential id.
   *       404:
   *         description: The credential is not one the user can use.
   */
  router.put(
    "/folder-auth/:protocol",
    authenticateJWT,
    requireDataAccess,
    async (req: Request, res: Response) => {
      try {
        const userId = (req as AuthenticatedRequest).userId;
        const protocol = req.params.protocol;
        const folder = folderParam(req.body?.folder);
        const credentialId = req.body?.credentialId ?? null;
        if (!folder) return res.status(400).json({ error: "Invalid folder" });
        if (!isAuthOverrideProtocol(protocol)) {
          return res
            .status(400)
            .json({ error: "Invalid authentication protocol" });
        }
        if (
          credentialId !== null &&
          (!Number.isInteger(credentialId) || credentialId <= 0)
        ) {
          return res.status(400).json({
            error: "credentialId must be a positive integer or null",
          });
        }

        const repository = createCurrentSharedFolderAuthOverrideRepository();
        if (credentialId === null) {
          await repository.clearCredential(userId, folder, protocol);
        } else {
          if (!(await findUsableCredential(credentialId, userId))) {
            return res.status(404).json({ error: "Credential not found" });
          }
          await repository.setCredential(
            userId,
            folder,
            protocol,
            credentialId,
          );
        }

        const { ipAddress, userAgent } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action:
            credentialId === null
              ? "clear_shared_folder_auth_override"
              : "set_shared_folder_auth_override",
          resourceType: "folder",
          resourceName: folder,
          details: JSON.stringify({ protocol, credentialId }),
          ipAddress,
          userAgent,
          success: true,
        }).catch(() => undefined);

        res.json({ success: true, folder, protocol, credentialId });
      } catch (error) {
        databaseLogger.error("Failed to set folder login", error);
        res.status(500).json({ error: "Failed to update credential" });
      }
    },
  );
}

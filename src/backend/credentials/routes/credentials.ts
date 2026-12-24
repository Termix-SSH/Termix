import type { AuthenticatedRequest } from "../../../types/index.js";
import express, { type Request, type Response } from "express";
import { getRequestMeta } from "../../audit/audit-logger.js";
import { auditSecretReveal } from "../../audit/secret-reveal.js";
import { authLogger } from "../../logging/logger.js";
import { registerCredentialBulkRoutes } from "./credential-bulk-routes.js";
import { registerCredentialKeyRoutes } from "./credential-key-routes.js";
import { registerCredentialCreateRoutes } from "./credential-create-routes.js";
import { registerCredentialHealthRoutes } from "./credential-health-routes.js";
import { registerCredentialHostChangeRoutes } from "./credential-host-change-routes.js";
import { registerCredentialChangeRoutes } from "./credential-change-routes.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostDefaultsRepository,
  createCurrentHostResolutionRepository,
} from "../../database/repositories/factory.js";
import { bulkColumns } from "../../hosts/bulk-edit.js";
import { saveHostEdit } from "../../hosts/host-update.js";
import { assertHostsUnlocked, sendHostLocked } from "../../hosts/locks.js";
import { rejectSharedCopyWrites } from "../../sync/shared-copy-guard.js";
import {
  credentialRowVersion,
  withEditLock,
} from "../../edits/edit-version.js";
import {
  formatCredentialOutput,
  formatSSHHostOutput,
} from "../credential-output.js";
import {
  findSharedCredentialForUser,
  listSharedCredentialsForUser,
} from "../shared-credentials.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";
import { registerTrashRoutes } from "../../trash/routes.js";
import { isNonEmptyString } from "../../utils/values.js";

const router = express.Router();
router.use(rejectSharedCopyWrites("credential", /^\/(\d+)$/));

registerTrashRoutes(router, {
  kinds: ["credential"],
  authenticateJWT,
  requireDataAccess,
  requireView: permissionManager.requirePermission("credentials.view"),
  requireCreate: permissionManager.requirePermission("credentials.create"),
  requireDelete: permissionManager.requirePermission("credentials.delete"),
});

/**
 * @openapi
 * /credentials:
 *   get:
 *     summary: Get all credentials
 *     description: Retrieves all SSH credentials for the authenticated user.
 *     tags:
 *       - Credentials
 *     responses:
 *       200:
 *         description: A list of credentials.
 *       400:
 *         description: Invalid userId.
 *       500:
 *         description: Failed to fetch credentials.
 */
router.get(
  "/",
  authenticateJWT,
  permissionManager.requirePermission("credentials.view"),
  requireDataAccess,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;

    if (!isNonEmptyString(userId)) {
      authLogger.warn("Invalid userId for credential fetch");
      return res.status(400).json({ error: "Invalid userId" });
    }

    try {
      const repository = createCurrentCredentialRepository();
      const versions = new Map(
        await Promise.all(
          (await repository.listByUserId(userId)).map(
            async (row) => [row.id, await credentialRowVersion(row)] as const,
          ),
        ),
      );
      const credentials = await repository.listDecryptedByUserId(userId);
      const own = credentials.map((cred) => ({
        ...formatCredentialOutput(cred),
        editVersion: versions.get(cred.id),
      }));

      // Credentials shared with this user, read from their own snapshots.
      const shared = await listSharedCredentialsForUser(userId);
      res.json([...own, ...shared]);
    } catch (err) {
      authLogger.error("Failed to fetch credentials", err);
      res.status(500).json({ error: "Failed to fetch credentials" });
    }
  },
);

/**
 * @openapi
 * /credentials/folders:
 *   get:
 *     summary: Get credential folders
 *     description: Retrieves all unique credential folders for the authenticated user.
 *     tags:
 *       - Credentials
 *     responses:
 *       200:
 *         description: A list of folder names.
 *       400:
 *         description: Invalid userId.
 *       500:
 *         description: Failed to fetch credential folders.
 */
router.get(
  "/folders",
  authenticateJWT,
  permissionManager.requirePermission("credentials.view"),
  requireDataAccess,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;

    if (!isNonEmptyString(userId)) {
      authLogger.warn("Invalid userId for credential folder fetch");
      return res.status(400).json({ error: "Invalid userId" });
    }

    try {
      res.json(await createCurrentCredentialRepository().listFolders(userId));
    } catch (err) {
      authLogger.error("Failed to fetch credential folders", err);
      res.status(500).json({ error: "Failed to fetch credential folders" });
    }
  },
);

// Registered here (before the PUT /:id route below) so the literal
// "/reorder" path segment is matched before Express falls through to the
// PUT /:id param route and treats "reorder" as an id.
registerCredentialBulkRoutes(
  router,
  authenticateJWT,
  permissionManager.requirePermission("credentials.edit"),
  requireDataAccess,
);
registerCredentialKeyRoutes(
  router,
  authenticateJWT,
  permissionManager.requirePermission("credentials.create"),
  permissionManager.requirePermission("credentials.view"),
);

registerCredentialCreateRoutes(router);
// Before /:id, which would take "health" and "changes" for an id.
registerCredentialHealthRoutes(router);
registerCredentialHostChangeRoutes(router);

/**
 * @openapi
 * /credentials/{id}:
 *   get:
 *     summary: Get a specific credential
 *     description: Retrieves a specific credential by its ID, including secrets.
 *     tags:
 *       - Credentials
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: The requested credential.
 *       400:
 *         description: Invalid request.
 *       404:
 *         description: Credential not found.
 *       500:
 *         description: Failed to fetch credential.
 */
router.get(
  "/:id",
  authenticateJWT,
  permissionManager.requirePermission("credentials.view"),
  requireDataAccess,
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    const id = String(req.params.id);

    if (!isNonEmptyString(userId) || !id) {
      authLogger.warn("Invalid request for credential fetch");
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      const credentialRepository = createCurrentCredentialRepository();
      const ownCredential = await credentialRepository.findDecryptedByIdForUser(
        userId,
        parseInt(id),
      );
      const credential =
        ownCredential ??
        (await findSharedCredentialForUser(parseInt(id), userId));

      if (!credential) {
        return res.status(404).json({ error: "Credential not found" });
      }

      const output = formatCredentialOutput(credential);

      if (credential.password) {
        output.password = credential.password;
      }
      output.hasKey = !!credential.key;
      output.hasKeyPassword = !!credential.keyPassword;
      if (credential.publicKey) {
        output.publicKey = credential.publicKey;
      }
      if (credential.certPublicKey) {
        output.certPublicKey = credential.certPublicKey;
      }
      if (credential.keyPassword) {
        output.keyPassword = credential.keyPassword;
      }

      await auditSecretReveal(req, {
        resourceType: "credential",
        resourceId: id,
        resourceName: credential.name as string | null,
        fields: (["password", "keyPassword"] as const).filter(
          (field) => credential[field],
        ),
      });
      res.json(output);
    } catch (err) {
      authLogger.error("Failed to fetch credential", err);
      res.status(500).json({
        error: "Failed to fetch credential",
      });
    }
  },
);

registerCredentialChangeRoutes(router);

/**
 * @openapi
 * /credentials/{id}/apply-to-host/{hostId}:
 *   post:
 *     summary: Apply a credential to a host
 *     description: Applies a credential to an SSH host for quick application.
 *     tags:
 *       - Credentials
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *       - in: path
 *         name: hostId
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Credential applied to host successfully.
 *       400:
 *         description: Invalid request.
 *       404:
 *         description: Credential or host not found.
 *       500:
 *         description: Failed to apply credential to host.
 */
router.post(
  "/:id/apply-to-host/:hostId",
  authenticateJWT,
  permissionManager.requirePermission("credentials.edit"),
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    const credentialId = Number(req.params.id);
    const hostId = Number(req.params.hostId);

    if (!isNonEmptyString(userId) || !credentialId || !hostId) {
      authLogger.warn("Invalid request for credential application");
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      const credentials = createCurrentCredentialRepository();
      if (!(await credentials.findByIdForUser(userId, credentialId))) {
        return res.status(404).json({ error: "Credential not found" });
      }
      const [host] = await createCurrentHostDefaultsRepository().listHosts({
        hostIds: [hostId],
      });
      if (!host || host.userId !== userId) {
        return res.status(404).json({ error: "Host not found" });
      }
      assertHostsUnlocked([hostId]);

      const { columns, body } = bulkColumns({ credentialId }, host, true);
      const saved = await withEditLock(`host:${hostId}`, () =>
        saveHostEdit({
          userId,
          hostId: String(hostId),
          hostData: { name: host.name, ip: host.ip, ...body },
          columns,
          protocolAuthPatch: null,
          requestMeta: getRequestMeta(req),
        }),
      );
      if ("error" in saved) {
        return res.status(saved.status).json({ error: saved.error });
      }

      await credentials.recordUsage(userId, credentialId, hostId);
      res.json({ message: "Credential applied to host successfully" });
    } catch (err) {
      if (sendHostLocked(res, err)) return;
      authLogger.error("Failed to apply credential to host", err);
      res.status(500).json({
        error: "Failed to apply credential to host",
      });
    }
  },
);

/**
 * @openapi
 * /credentials/{id}/hosts:
 *   get:
 *     summary: Get hosts using a credential
 *     description: Retrieves a list of hosts that are using a specific credential.
 *     tags:
 *       - Credentials
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: A list of hosts.
 *       400:
 *         description: Invalid request.
 *       500:
 *         description: Failed to fetch hosts using credential.
 */
router.get(
  "/:id/hosts",
  authenticateJWT,
  permissionManager.requirePermission("credentials.view"),
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    const credentialId = String(req.params.id);

    if (!isNonEmptyString(userId) || !credentialId) {
      authLogger.warn("Invalid request for credential hosts fetch");
      return res.status(400).json({ error: "Invalid request" });
    }

    try {
      const hostsUsingCredential =
        await createCurrentHostResolutionRepository().listHostsUsingCredentialForUser(
          userId,
          parseInt(credentialId),
        );

      res.json(hostsUsingCredential.map((host) => formatSSHHostOutput(host)));
    } catch (err) {
      authLogger.error("Failed to fetch hosts using credential", err);
      res.status(500).json({
        error: "Failed to fetch hosts using credential",
      });
    }
  },
);

/**
 * @openapi
 * /credentials/folders/rename:
 *   put:
 *     summary: Rename a credential folder
 *     description: Renames a credential folder for the authenticated user.
 *     tags:
 *       - Credentials
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               oldName:
 *                 type: string
 *               newName:
 *                 type: string
 *     responses:
 *       200:
 *         description: Folder renamed successfully.
 *       400:
 *         description: Both oldName and newName are required.
 *       500:
 *         description: Failed to rename folder.
 */
router.put(
  "/folders/rename",
  authenticateJWT,
  permissionManager.requirePermission("credentials.edit"),
  async (req: Request, res: Response) => {
    const userId = (req as AuthenticatedRequest).userId;
    const { oldName, newName } = req.body;

    if (!isNonEmptyString(oldName) || !isNonEmptyString(newName)) {
      return res
        .status(400)
        .json({ error: "Both oldName and newName are required" });
    }

    if (oldName === newName) {
      return res
        .status(400)
        .json({ error: "Old name and new name cannot be the same" });
    }

    try {
      await createCurrentCredentialRepository().renameFolder(
        userId,
        oldName,
        newName,
      );

      res.json({ success: true, message: "Folder renamed successfully" });
    } catch (error) {
      authLogger.error("Error renaming credential folder:", error);
      res.status(500).json({ error: "Failed to rename folder" });
    }
  },
);

export default router;

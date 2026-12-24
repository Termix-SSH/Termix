import {
  CredentialStorageError,
  sendCredentialStorageOff,
} from "../../hosts/credential-storage.js";
import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, Response, Router } from "express";
import { authLogger } from "../../logging/logger.js";
import {
  addsSecretReference,
  OWNER_REFERENCE_ERROR,
} from "../../hosts/shared-edit.js";
import { parseKeyForStorage } from "../../hosts/stored-ssh-key.js";
import {
  changedFields,
  credentialEditVersion,
  editConflict,
  withEditLock,
} from "../../edits/edit-version.js";
import { readDeleteMode } from "../../trash/routes.js";
import { deleteOwnedCredential } from "../../hosts/delete-credential.js";
import {
  logAudit,
  getAuditUsername,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import { createCurrentCredentialRepository } from "../../database/repositories/factory.js";
import { getCredentialTypes } from "../credential-types.js";
import { formatCredentialOutput } from "../credential-output.js";
import {
  findSharedCredentialForUser,
  resolveEditableCredentialOwner,
} from "../shared-credentials.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";
import { isNonEmptyString } from "../../utils/values.js";
import { changesLogin, refusedWhileChanging } from "../change/busy.js";
import { isReminder } from "../../../types/credential-health.js";

export function registerCredentialChangeRoutes(router: Router) {
  /**
   * @openapi
   * /credentials/{id}:
   *   put:
   *     summary: Update a credential
   *     description: Updates a specific credential by its ID. Send editVersion from GET /credentials to be told when someone else saved the credential in between.
   *     tags:
   *       - Credentials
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
   *               name:
   *                 type: string
   *               description:
   *                 type: string
   *               secretReminder:
   *                 type: string
   *                 nullable: true
   *                 description: When to remind about changing the secret. 90, 180 or 365 (days), a date as YYYY-MM-DD, or null for none.
   *     responses:
   *       200:
   *         description: The updated credential.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Credential not found.
   *       409:
   *         description: The credential changed since editVersion was read. The answer has code EDIT_CONFLICT, the changed field names and the current credential. Secrets are only named. The code LOGIN_CHANGING means the login is being changed on hosts.
   *       500:
   *         description: Failed to update credential.
   */
  router.put(
    "/:id",
    authenticateJWT,
    permissionManager.requirePermission("credentials.edit"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const updateData = req.body;

      if (!isNonEmptyString(userId) || !id) {
        authLogger.warn("Invalid request for credential update");
        return res.status(400).json({ error: "Invalid request" });
      }
      const credentialId = parseInt(id);
      authLogger.info("Updating SSH credential", {
        operation: "credential_update",
        userId,
        credentialId,
        changes: Object.keys(updateData),
      });

      try {
        // A recipient holding "manage" edits the owner's row on the owner's
        // behalf; the row stays encrypted under the owner's key and every
        // recipient's snapshot is rebuilt below.
        const editableOwnerId = await resolveEditableCredentialOwner(
          credentialId,
          userId,
        );
        const existingCredential = editableOwnerId
          ? await createCurrentCredentialRepository().findDecryptedByIdForUser(
              editableOwnerId,
              credentialId,
            )
          : null;

        if (!existingCredential || !editableOwnerId) {
          return res.status(404).json({ error: "Credential not found" });
        }

        const updateFields: Record<string, string | null | undefined> = {};

        if (updateData.name !== undefined)
          updateFields.name = updateData.name.trim();
        if (updateData.description !== undefined)
          updateFields.description = updateData.description?.trim() || null;
        if (updateData.folder !== undefined)
          updateFields.folder = updateData.folder?.trim() || null;
        if (updateData.tags !== undefined) {
          updateFields.tags = Array.isArray(updateData.tags)
            ? updateData.tags.join(",")
            : updateData.tags || "";
        }
        if (updateData.username !== undefined)
          updateFields.username = updateData.username?.trim() || null;
        if (updateData.authType !== undefined) {
          if (!getCredentialTypes().includes(updateData.authType)) {
            return res.status(400).json({
              error: `Auth type must be one of: ${getCredentialTypes().join(", ")}`,
            });
          }
          updateFields.authType = updateData.authType;
        }
        if (updateData.keyType !== undefined)
          updateFields.keyType = updateData.keyType;
        if (updateData.secretReminder !== undefined) {
          const reminder = updateData.secretReminder || null;
          if (reminder !== null && !isReminder(reminder)) {
            return res.status(400).json({ error: "Invalid reminder" });
          }
          updateFields.secretReminder = reminder;
        }

        if (updateData.password !== undefined) {
          updateFields.password = updateData.password || null;
        }
        if (updateData.key !== undefined) {
          updateFields.key = updateData.key || null;

          if (
            updateData.key &&
            (updateData.authType ?? existingCredential.authType) === "key"
          ) {
            const keyInfo = parseKeyForStorage(
              updateData.key,
              updateData.keyPassword,
            );
            if (!keyInfo.success) {
              authLogger.warn("SSH key parsing failed during update", {
                operation: "credential_update",
                userId,
                credentialId,
                error: keyInfo.error,
              });
              return res.status(400).json({
                error: keyInfo.error
                  ? `Invalid SSH key: ${keyInfo.error}`
                  : "Unrecognized SSH key format. Use an OpenSSH, PEM, or PuTTY PPK v2 RSA/DSA private key.",
              });
            }
            updateFields.privateKey = keyInfo.privateKey;
            updateFields.publicKey = keyInfo.reference
              ? updateData.publicKey?.trim() || null
              : keyInfo.publicKey;
            updateFields.detectedKeyType = keyInfo.keyType || null;
          }
        }
        if (updateData.keyPassword !== undefined) {
          updateFields.keyPassword = updateData.keyPassword || null;
        }
        if (updateData.certPublicKey !== undefined) {
          updateFields.certPublicKey = updateData.certPublicKey?.trim() || null;
        }

        if (
          editableOwnerId !== userId &&
          addsSecretReference(updateFields, existingCredential, [
            "username",
            "password",
            "key",
            "privateKey",
            "keyPassword",
          ])
        ) {
          return res.status(403).json({ error: OWNER_REFERENCE_ERROR });
        }

        if (Object.keys(updateFields).length === 0) {
          return res.json(formatCredentialOutput(existingCredential));
        }

        if (
          changesLogin(existingCredential, updateFields) &&
          (await refusedWhileChanging(credentialId, res))
        ) {
          return;
        }

        const credentialRepository = createCurrentCredentialRepository();
        const saved = await withEditLock(
          `credential:${credentialId}`,
          async () => {
            const changed =
              updateData.editVersion === undefined
                ? null
                : changedFields(
                    updateData.editVersion,
                    await credentialEditVersion(credentialId),
                  );
            if (changed) return { changed };
            return {
              updated: await credentialRepository.updateEncryptedForUser(
                editableOwnerId,
                credentialId,
                updateFields,
              ),
            };
          },
        );
        if (saved.changed) {
          const editVersion = await credentialEditVersion(credentialId);
          const current =
            editableOwnerId === userId
              ? await credentialRepository.findDecryptedByIdForUser(
                  userId,
                  credentialId,
                )
              : await findSharedCredentialForUser(credentialId, userId);
          if (!current)
            return res.status(404).json({ error: "Credential not found" });
          return res.status(409).json(
            editConflict(saved.changed, {
              ...formatCredentialOutput(current),
              editVersion,
            }),
          );
        }
        const updatedCredential =
          saved.updated ??
          (await credentialRepository.findDecryptedByIdForUser(
            editableOwnerId,
            credentialId,
          ));

        const { SharedHostSecretsManager } =
          await import("../../rbac/shared-host-secrets-manager.js");
        await SharedHostSecretsManager.getInstance().resyncHostsForCredential(
          credentialId,
          editableOwnerId,
        );
        const { SharedCredentialSecretsManager } =
          await import("../../rbac/shared-credential-secrets-manager.js");
        await SharedCredentialSecretsManager.getInstance().resyncCredential(
          credentialId,
          editableOwnerId,
        );

        authLogger.success("SSH credential updated", {
          operation: "credential_update_success",
          userId,
          credentialId,
        });

        const { ipAddress: cuIp, userAgent: cuUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "update_credential",
          resourceType: "credential",
          resourceId: id,
          resourceName: String(existingCredential.name ?? id),
          ipAddress: cuIp,
          userAgent: cuUa,
          success: true,
        });

        res.json({
          ...formatCredentialOutput(updatedCredential ?? existingCredential),
          editVersion: await credentialEditVersion(credentialId),
        });
      } catch (err) {
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        authLogger.error("Failed to update credential", err);
        res.status(500).json({
          error: "Failed to update credential",
        });
      }
    },
  );

  /**
   * @openapi
   * /credentials/{id}:
   *   delete:
   *     summary: Delete a credential
   *     description: Moves a credential to the trash, or deletes it for good with forGood or when the trash is off.
   *     tags:
   *       - Credentials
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
   *         description: Credential deleted. trashId names it in the trash, null when it is gone for good.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Credential not found.
   *       409:
   *         description: The login is being changed on hosts. The code is LOGIN_CHANGING.
   *       500:
   *         description: Failed to delete credential.
   */
  router.delete(
    "/:id",
    authenticateJWT,
    permissionManager.requirePermission("credentials.delete"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;

      if (!isNonEmptyString(userId) || !id) {
        authLogger.warn("Invalid request for credential deletion");
        return res.status(400).json({ error: "Invalid request" });
      }
      authLogger.info("Deleting SSH credential", {
        operation: "credential_delete",
        userId,
        credentialId: parseInt(id),
      });

      try {
        const credentialId = parseInt(id);
        if (await refusedWhileChanging(credentialId, res)) return;
        const deleted = await deleteOwnedCredential(userId, credentialId, {
          mode: readDeleteMode(req),
        });
        if (!deleted) {
          return res.status(404).json({ error: "Credential not found" });
        }

        authLogger.success("SSH credential deleted", {
          operation: "credential_delete_success",
          userId,
          credentialId,
        });

        const { ipAddress: cdIp, userAgent: cdUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "delete_credential",
          resourceType: "credential",
          resourceId: id,
          resourceName: String(deleted.name ?? id),
          details: JSON.stringify({ forGood: !deleted.trashId }),
          ipAddress: cdIp,
          userAgent: cdUa,
          success: true,
        });

        res.json({
          message: "Credential deleted successfully",
          trashId: deleted.trashId,
        });
      } catch (err) {
        authLogger.error("Failed to delete credential", err);
        res.status(500).json({
          error: "Failed to delete credential",
        });
      }
    },
  );
}

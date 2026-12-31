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
import {
  checkLogin,
  CredentialInputError,
  keyColumns,
  NO_KEY_COLUMNS,
  sentName,
  sentReminder,
  sentTags,
  sentText,
} from "../credential-input.js";
import type {
  CredentialRecord,
  NewCredentialRecord,
} from "../../database/repositories/credential-repository.js";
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
import { changesLogin, refusedWhileChanging } from "../change/busy.js";
import { credentialLoginChanged } from "../login-changed.js";

type Body = Record<string, unknown>;
type EditedColumns = Partial<Omit<NewCredentialRecord, "id" | "userId">>;

const FREE_TEXT = [
  "description",
  "folder",
  "username",
  "keyType",
  "certPublicKey",
] as const;

/** The columns an edit writes, from the request body. */
function editedColumns(body: Body, saved: CredentialRecord): EditedColumns {
  const columns: EditedColumns = {};
  if (body.name !== undefined) columns.name = sentName(body);
  if (body.tags !== undefined) columns.tags = sentTags(body);
  if (body.secretReminder !== undefined) {
    columns.secretReminder = sentReminder(body);
  }
  for (const field of FREE_TEXT) {
    const value = sentText(body, field);
    if (value !== undefined) columns[field] = value;
  }
  for (const field of ["password", "keyPassword"] as const) {
    const value = sentText(body, field, true);
    if (value !== undefined) columns[field] = value;
  }
  if (body.authType !== undefined) {
    if (!getCredentialTypes().includes(body.authType as string)) {
      throw new CredentialInputError(
        `Auth type must be one of: ${getCredentialTypes().join(", ")}`,
      );
    }
    columns.authType = body.authType as string;
  }
  // Signing in reads the copies first, so they go when the key goes.
  const key = sentText(body, "key", true);
  if (key === null) Object.assign(columns, NO_KEY_COLUMNS);
  if (key) {
    Object.assign(
      columns,
      (columns.authType ?? saved.authType) === "key"
        ? keyColumns(
            key,
            columns.keyPassword === undefined
              ? saved.keyPassword
              : columns.keyPassword,
            sentText(body, "publicKey"),
          )
        : { ...NO_KEY_COLUMNS, key },
    );
  }
  if (changesLogin(saved, columns)) checkLogin({ ...saved, ...columns });
  return columns;
}

/** Everyone who got a copy of this login gets the new one. */
async function refreshCopies(
  credentialId: number,
  ownerId: string,
): Promise<void> {
  const { SharedHostSecretsManager } =
    await import("../../rbac/shared-host-secrets-manager.js");
  await SharedHostSecretsManager.getInstance().resyncHostsForCredential(
    credentialId,
    ownerId,
  );
  const { SharedCredentialSecretsManager } =
    await import("../../rbac/shared-credential-secrets-manager.js");
  await SharedCredentialSecretsManager.getInstance().resyncCredential(
    credentialId,
    ownerId,
  );
}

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
      const credentialId = Number(req.params.id);
      if (!Number.isInteger(credentialId)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      const body = (req.body ?? {}) as Body;
      authLogger.info("Updating SSH credential", {
        operation: "credential_update",
        userId,
        credentialId,
        changes: Object.keys(body),
      });

      try {
        // A recipient holding "manage" edits the owner's row on the owner's
        // behalf; the row stays encrypted under the owner's key and every
        // recipient's snapshot is rebuilt below.
        const ownerId = await resolveEditableCredentialOwner(
          credentialId,
          userId,
        );
        const credentialRepository = createCurrentCredentialRepository();
        const existingCredential = ownerId
          ? await credentialRepository.findDecryptedByIdForUser(
              ownerId,
              credentialId,
            )
          : null;
        if (!existingCredential || !ownerId) {
          return res.status(404).json({ error: "Credential not found" });
        }

        const columns = editedColumns(body, existingCredential);
        if (
          ownerId !== userId &&
          addsSecretReference(columns, existingCredential, [
            "username",
            "password",
            "key",
            "privateKey",
            "keyPassword",
          ])
        ) {
          return res.status(403).json({ error: OWNER_REFERENCE_ERROR });
        }
        const answer = async () => {
          const own = ownerId === userId;
          const now = own
            ? await credentialRepository.findDecryptedByIdForUser(
                userId,
                credentialId,
              )
            : await findSharedCredentialForUser(credentialId, userId);
          if (!now) return null;
          return {
            ...(own ? formatCredentialOutput(now) : now),
            editVersion: await credentialEditVersion(credentialId),
          };
        };
        if (Object.keys(columns).length === 0) return res.json(await answer());
        const newLogin = changesLogin(existingCredential, columns);
        if (newLogin && (await refusedWhileChanging(credentialId, res))) {
          return;
        }

        const { changed, updated } = await withEditLock(
          `credential:${credentialId}`,
          async () => {
            const changed = changedFields(
              body.editVersion,
              await credentialEditVersion(credentialId),
            );
            if (changed) return { changed };
            const updated = await credentialRepository.updateEncryptedForUser(
              ownerId,
              credentialId,
              columns,
            );
            return { updated };
          },
        );
        if (updated) await refreshCopies(credentialId, ownerId);
        if (updated && newLogin) await credentialLoginChanged(credentialId);
        const current = await answer();
        if (!current || (!changed && !updated)) {
          return res.status(404).json({ error: "Credential not found" });
        }
        if (changed)
          return res.status(409).json(editConflict(changed, current));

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
          resourceId: String(credentialId),
          resourceName: existingCredential.name,
          ipAddress: cuIp,
          userAgent: cuUa,
          success: true,
        });

        res.json(current);
      } catch (err) {
        if (err instanceof CredentialInputError) {
          return res.status(400).json({ error: err.message });
        }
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
      const credentialId = Number(req.params.id);
      if (!Number.isInteger(credentialId)) {
        return res.status(400).json({ error: "Invalid request" });
      }
      authLogger.info("Deleting SSH credential", {
        operation: "credential_delete",
        userId,
        credentialId,
      });

      try {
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
          resourceId: String(credentialId),
          resourceName: String(deleted.name ?? credentialId),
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

import { deviceLoginsAvailable } from "../../hosts/device-auth.js";
import {
  CredentialStorageError,
  credentialStorageAllowed,
  sendCredentialStorageOff,
  storedSecretFields,
} from "../../hosts/credential-storage.js";
import type { AuthenticatedRequest } from "../../../types/index.js";
import type { Request, Response, Router } from "express";
import { authLogger } from "../../logging/logger.js";
import {
  logAudit,
  getAuditUsername,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import { createCurrentCredentialRepository } from "../../database/repositories/factory.js";
import { getCredentialTypes } from "../credential-types.js";
import {
  formatCredentialOutput,
  secretMayBeShown,
} from "../credential-output.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";
import type { CredentialRecord } from "../../database/repositories/credential-repository.js";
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

type Columns = Record<string, unknown>;

/** The columns of a new credential, from the request body. */
function newColumns(body: Columns): Columns {
  const { authType } = body;
  if (!getCredentialTypes().includes(authType as string)) {
    throw new CredentialInputError(
      `Auth type must be one of: ${getCredentialTypes().join(", ")}`,
    );
  }
  const isKey = authType === "key";
  const key = isKey ? sentText(body, "key", true) : null;
  const keyPassword = isKey ? sentText(body, "keyPassword", true) : null;
  const password =
    authType === "password" ? sentText(body, "password", true) : null;
  const username = sentText(body, "username") ?? null;
  checkLogin({ authType, username, password, key });
  return {
    name: sentName(body),
    description: sentText(body, "description") ?? null,
    folder: sentText(body, "folder") ?? null,
    tags: sentTags(body),
    authType,
    username,
    password: password ?? null,
    ...(key
      ? keyColumns(key, keyPassword, sentText(body, "publicKey"))
      : NO_KEY_COLUMNS),
    keyPassword: keyPassword ?? null,
    keyType: sentText(body, "keyType") ?? null,
    certPublicKey: isKey ? (sentText(body, "certPublicKey") ?? null) : null,
    secretReminder: sentReminder(body),
    localOnly: deviceLoginsAvailable() && body.localOnly === true,
  };
}

/** The columns of a copy, with what the request changes on it. */
function copyColumns(source: CredentialRecord, body: Columns): Columns {
  const pick = (
    field: "username" | "password" | "key" | "keyPassword" | "certPublicKey",
    keepSpaces = false,
  ) => {
    const sent = sentText(body, field, keepSpaces);
    return sent === undefined ? source[field] : sent;
  };
  const { authType } = source;
  const isKey = authType === "key";
  const password = authType === "password" ? pick("password", true) : null;
  const key = isKey ? pick("key", true) : null;
  const keyPassword = isKey ? pick("keyPassword", true) : null;
  const username = pick("username");
  checkLogin({ authType, username, password, key });
  const sameSecret = isKey ? key === source.key : password === source.password;
  return {
    name: sentName(body),
    description: source.description,
    folder: source.folder,
    tags: source.tags,
    authType,
    username,
    password,
    ...(key ? keyColumns(key, keyPassword, source.publicKey) : NO_KEY_COLUMNS),
    keyPassword,
    keyType: source.keyType,
    certPublicKey: isKey ? pick("certPublicKey") : null,
    secretReminder: source.secretReminder,
    // The same secret keeps its age; a new one starts now.
    secretChangedAt: sameSecret ? source.secretChangedAt : undefined,
    localOnly: source.localOnly,
  };
}

export function registerCredentialCreateRoutes(router: Router) {
  /**
   * @openapi
   * /credentials:
   *   post:
   *     summary: Create a new credential
   *     description: Creates a new SSH credential for the authenticated user.
   *     tags:
   *       - Credentials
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
   *               folder:
   *                 type: string
   *               tags:
   *                 type: array
   *                 items:
   *                   type: string
   *               authType:
   *                 type: string
   *                 enum: [password, key]
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *               key:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *               keyType:
   *                 type: string
   *     responses:
   *       201:
   *         description: Credential created successfully.
   *       400:
   *         description: Invalid request body.
   *       500:
   *         description: Failed to create credential.
   */
  router.post(
    "/",
    authenticateJWT,
    permissionManager.requirePermission("credentials.create"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const body = (req.body ?? {}) as Columns;

      if (
        !credentialStorageAllowed() &&
        storedSecretFields("ssh_credentials", body).length > 0
      ) {
        return sendCredentialStorageOff(res);
      }

      try {
        const columns = newColumns(body);
        const created =
          await createCurrentCredentialRepository().createEncryptedForUser(
            userId,
            { ...columns, userId, usageCount: 0, lastUsed: null },
          );

        const { ipAddress: ccIp, userAgent: ccUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "create_credential",
          resourceType: "credential",
          resourceId: String(created.id),
          resourceName: created.name,
          ipAddress: ccIp,
          userAgent: ccUa,
          success: true,
        });

        authLogger.success(
          `SSH credential created: ${created.name} (${created.authType}) by user ${userId}`,
          {
            operation: "credential_create_success",
            userId,
            credentialId: created.id,
          },
        );

        res.status(201).json(formatCredentialOutput(created));
      } catch (err) {
        if (err instanceof CredentialInputError) {
          return res.status(400).json({ error: err.message });
        }
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        authLogger.error("Failed to create credential in database", err, {
          operation: "credential_create",
          userId,
        });
        res.status(500).json({
          error: "Failed to create credential",
        });
      }
    },
  );

  /**
   * @openapi
   * /credentials/{id}/duplicate:
   *   post:
   *     summary: Duplicate a credential
   *     description: Creates a new credential from an existing one, optionally overriding fields (e.g. password), leaving the original credential untouched.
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
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *               key:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *     responses:
   *       201:
   *         description: New credential created from the duplicate.
   *       400:
   *         description: Invalid request.
   *       404:
   *         description: Credential not found.
   *       500:
   *         description: Failed to duplicate credential.
   */
  router.post(
    "/:id/duplicate",
    authenticateJWT,
    permissionManager.requirePermission("credentials.create"),
    requireDataAccess,
    async (req: Request, res: Response) => {
      const userId = (req as AuthenticatedRequest).userId;
      const credentialId = Number(req.params.id);
      if (!Number.isInteger(credentialId)) {
        return res.status(400).json({ error: "Invalid request" });
      }

      try {
        const credentialRepository = createCurrentCredentialRepository();
        const source = await credentialRepository.findDecryptedByIdForUser(
          userId,
          credentialId,
        );

        if (!source || !secretMayBeShown(source)) {
          return res.status(404).json({ error: "Credential not found" });
        }

        const created = await credentialRepository.createEncryptedForUser(
          userId,
          {
            ...copyColumns(source, (req.body ?? {}) as Columns),
            userId,
            usageCount: 0,
            lastUsed: null,
          },
        );

        const { ipAddress: dupIp, userAgent: dupUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "duplicate_credential",
          resourceType: "credential",
          resourceId: String(created.id),
          resourceName: created.name,
          ipAddress: dupIp,
          userAgent: dupUa,
          success: true,
        });

        authLogger.success(
          `SSH credential duplicated: ${created.name} (from ${credentialId}) by user ${userId}`,
          {
            operation: "credential_duplicate_success",
            userId,
            sourceCredentialId: credentialId,
            credentialId: created.id,
          },
        );

        res.status(201).json(formatCredentialOutput(created));
      } catch (err) {
        if (err instanceof CredentialInputError) {
          return res.status(400).json({ error: err.message });
        }
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        authLogger.error("Failed to duplicate credential", err, {
          operation: "credential_duplicate",
          userId,
          credentialId,
        });
        res.status(500).json({
          error: "Failed to duplicate credential",
        });
      }
    },
  );
}

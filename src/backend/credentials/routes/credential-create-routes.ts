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
import { parseKeyForStorage } from "../../hosts/stored-ssh-key.js";
import {
  logAudit,
  getAuditUsername,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import { createCurrentCredentialRepository } from "../../database/repositories/factory.js";
import { getCredentialTypes } from "../credential-types.js";
import { formatCredentialOutput } from "../credential-output.js";
import {
  authenticateJWT,
  permissionManager,
  requireDataAccess,
} from "./guards.js";
import { isNonEmptyString } from "../../utils/values.js";
import { isReminder } from "../../../types/credential-health.js";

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
      const {
        name,
        description,
        folder,
        tags,
        authType,
        username,
        password,
        key,
        keyPassword,
        keyType,
        certPublicKey,
        secretReminder,
      } = req.body;

      if (secretReminder && !isReminder(secretReminder)) {
        return res.status(400).json({ error: "Invalid reminder" });
      }

      if (
        !credentialStorageAllowed() &&
        storedSecretFields("ssh_credentials", req.body ?? {}).length > 0
      ) {
        return sendCredentialStorageOff(res);
      }

      if (!isNonEmptyString(userId) || !isNonEmptyString(name)) {
        authLogger.warn("Invalid credential creation data validation failed", {
          operation: "credential_create",
          userId,
          hasName: !!name,
        });
        return res.status(400).json({ error: "Name is required" });
      }

      const credentialTypes = getCredentialTypes();
      if (!credentialTypes.includes(authType)) {
        authLogger.warn("Invalid auth type provided", {
          operation: "credential_create",
          userId,
          name,
          authType,
        });
        return res.status(400).json({
          error: `Auth type must be one of: ${credentialTypes.join(", ")}`,
        });
      }

      try {
        if (authType === "password" && !password) {
          authLogger.warn("Password required for password authentication", {
            operation: "credential_create",
            userId,
            name,
            authType,
          });
          return res.status(400).json({
            error: "Password is required for password authentication",
          });
        }
        if (authType === "key" && !key) {
          authLogger.warn("SSH key required for key authentication", {
            operation: "credential_create",
            userId,
            name,
            authType,
          });
          return res
            .status(400)
            .json({ error: "SSH key is required for key authentication" });
        }
        const plainPassword =
          authType === "password" && password ? password : null;
        const plainKey = authType === "key" && key ? key : null;
        const plainKeyPassword =
          authType === "key" && keyPassword ? keyPassword : null;

        let keyInfo = null;
        if (authType === "key" && plainKey) {
          keyInfo = parseKeyForStorage(plainKey, plainKeyPassword);
          if (!keyInfo.success) {
            authLogger.warn("SSH key parsing failed", {
              operation: "credential_create",
              userId,
              name,
              error: keyInfo.error,
            });
            return res.status(400).json({
              error: keyInfo.error
                ? `Invalid SSH key: ${keyInfo.error}`
                : "Unrecognized SSH key format. Use an OpenSSH, PEM, or PuTTY PPK v2 RSA/DSA private key.",
            });
          }
        }

        const credentialData = {
          userId,
          name: name.trim(),
          description: description?.trim() || null,
          folder: folder?.trim() || null,
          tags: Array.isArray(tags) ? tags.join(",") : tags || "",
          authType,
          username: username?.trim() || null,
          password: plainPassword,
          key: plainKey,
          privateKey: keyInfo?.privateKey || plainKey,
          publicKey:
            keyInfo?.publicKey ||
            (keyInfo?.reference && typeof req.body?.publicKey === "string"
              ? req.body.publicKey.trim() || null
              : null),
          keyPassword: plainKeyPassword,
          keyType: keyType || null,
          detectedKeyType: keyInfo?.keyType || null,
          certPublicKey:
            authType === "key" && certPublicKey ? certPublicKey.trim() : null,
          secretReminder: secretReminder || null,
          usageCount: 0,
          lastUsed: null,
          localOnly: deviceLoginsAvailable() && req.body?.localOnly === true,
        };

        const created =
          await createCurrentCredentialRepository().createEncryptedForUser(
            userId,
            credentialData,
          );

        const { ipAddress: ccIp, userAgent: ccUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "create_credential",
          resourceType: "credential",
          resourceId: String(created.id),
          resourceName: name,
          ipAddress: ccIp,
          userAgent: ccUa,
          success: true,
        });

        authLogger.success(
          `SSH credential created: ${name} (${authType}) by user ${userId}`,
          {
            operation: "credential_create_success",
            userId,
            credentialId: created.id,
            name,
            authType,
            username,
          },
        );

        res.status(201).json(formatCredentialOutput(created));
      } catch (err) {
        if (err instanceof CredentialStorageError) {
          return sendCredentialStorageOff(res);
        }
        authLogger.error("Failed to create credential in database", err, {
          operation: "credential_create",
          userId,
          name,
          authType,
          username,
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
      const id = Array.isArray(req.params.id)
        ? req.params.id[0]
        : req.params.id;
      const { name, username, password, key, keyPassword, certPublicKey } =
        req.body ?? {};

      if (!isNonEmptyString(userId) || !id) {
        authLogger.warn("Invalid request for credential duplicate");
        return res.status(400).json({ error: "Invalid request" });
      }
      if (!isNonEmptyString(name)) {
        return res.status(400).json({ error: "Name is required" });
      }

      const credentialId = parseInt(id);

      try {
        const credentialRepository = createCurrentCredentialRepository();
        const source = await credentialRepository.findDecryptedByIdForUser(
          userId,
          credentialId,
        );

        if (!source) {
          return res.status(404).json({ error: "Credential not found" });
        }

        const authType = source.authType;
        const plainPassword =
          password !== undefined ? password || null : source.password;
        const plainKey = key !== undefined ? key || null : source.key;
        const plainKeyPassword =
          keyPassword !== undefined ? keyPassword || null : source.keyPassword;

        let keyInfo = null;
        if (authType === "key" && plainKey) {
          keyInfo = parseKeyForStorage(plainKey, plainKeyPassword);
          if (!keyInfo.success) {
            return res.status(400).json({
              error: keyInfo.error
                ? `Invalid SSH key: ${keyInfo.error}`
                : "Unrecognized SSH key format. Use an OpenSSH, PEM, or PuTTY PPK v2 RSA/DSA private key.",
            });
          }
        }

        const credentialData = {
          userId,
          name: name.trim(),
          description: source.description,
          folder: source.folder,
          tags: source.tags,
          authType,
          username:
            username !== undefined ? username?.trim() || null : source.username,
          password: authType === "password" ? plainPassword : null,
          key: authType === "key" ? plainKey : null,
          privateKey:
            authType === "key" ? keyInfo?.privateKey || plainKey : null,
          publicKey:
            authType === "key"
              ? keyInfo?.publicKey ||
                (keyInfo?.reference ? source.publicKey || null : null)
              : null,
          keyPassword: authType === "key" ? plainKeyPassword : null,
          keyType: source.keyType,
          detectedKeyType: authType === "key" ? keyInfo?.keyType || null : null,
          certPublicKey:
            authType === "key"
              ? certPublicKey !== undefined
                ? certPublicKey?.trim() || null
                : source.certPublicKey
              : null,
          secretReminder: source.secretReminder,
          // The same secret keeps its age; a new one starts now.
          secretChangedAt: (
            authType === "password"
              ? plainPassword === source.password
              : plainKey === source.key
          )
            ? source.secretChangedAt
            : undefined,
          usageCount: 0,
          lastUsed: null,
        };

        const created = await credentialRepository.createEncryptedForUser(
          userId,
          credentialData,
        );

        const { ipAddress: dupIp, userAgent: dupUa } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "duplicate_credential",
          resourceType: "credential",
          resourceId: String(created.id),
          resourceName: name,
          ipAddress: dupIp,
          userAgent: dupUa,
          success: true,
        });

        authLogger.success(
          `SSH credential duplicated: ${name} (from ${credentialId}) by user ${userId}`,
          {
            operation: "credential_duplicate_success",
            userId,
            sourceCredentialId: credentialId,
            credentialId: created.id,
          },
        );

        res.status(201).json(formatCredentialOutput(created));
      } catch (err) {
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

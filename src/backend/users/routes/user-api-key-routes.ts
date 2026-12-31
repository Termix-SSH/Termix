import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import crypto from "crypto";
import { nanoid } from "nanoid";
import { hashToken } from "../../crypto/token-hash.js";
import { authLogger } from "../../logging/logger.js";
import {
  getAuditUsername,
  logAudit,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import {
  createCurrentApiKeyRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { ApiKeyInputError, readApiKeyInput } from "../api-key-input.js";

export function registerUserApiKeyRoutes(
  router: Router,
  requireAdmin: RequestHandler,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/api-keys/mine:
   *   get:
   *     summary: List your own API keys
   *     description: Returns the keys made for the signed in user, with when each was last used. Token hashes are never returned.
   *     tags:
   *       - API Keys
   *     parameters:
   *       - in: query
   *         name: userId
   *         schema:
   *           type: string
   *         description: Only this account's keys.
   *     responses:
   *       200:
   *         description: Your API keys.
   *       500:
   *         description: Failed to fetch API keys.
   */
  router.get("/api-keys/mine", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const keys = await createCurrentApiKeyRepository().list(userId);
      return res.json({ apiKeys: keys });
    } catch (err) {
      authLogger.error("Failed to list own API keys", err);
      return res.status(500).json({ error: "Failed to fetch API keys" });
    }
  });

  /**
   * @openapi
   * /users/api-keys/mine/revoke-all:
   *   post:
   *     summary: Revoke all your own API keys
   *     tags:
   *       - API Keys
   *     responses:
   *       200:
   *         description: Keys revoked. Returns how many.
   *       500:
   *         description: Failed to revoke API keys.
   */
  router.post(
    "/api-keys/mine/revoke-all",
    authenticateJWT,
    async (req, res) => {
      try {
        const userId = (req as AuthenticatedRequest).userId;
        const count = await createCurrentApiKeyRepository().deleteAll(userId);
        const { ipAddress, userAgent } = getRequestMeta(req);
        await logAudit({
          userId,
          username: await getAuditUsername(userId),
          action: "revoke_all_api_keys",
          resourceType: "api_key",
          resourceId: userId,
          details: JSON.stringify({ count }),
          ipAddress,
          userAgent,
          success: true,
        });
        return res.json({ count });
      } catch (err) {
        authLogger.error("Failed to revoke own API keys", err);
        return res.status(500).json({ error: "Failed to revoke API keys" });
      }
    },
  );

  /**
   * @openapi
   * /users/api-keys/mine/{keyId}:
   *   delete:
   *     summary: Revoke one of your own API keys
   *     tags:
   *       - API Keys
   *     parameters:
   *       - in: path
   *         name: keyId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: API key revoked.
   *       404:
   *         description: You have no key with this id.
   *       500:
   *         description: Failed to revoke the API key.
   */
  router.delete("/api-keys/mine/:keyId", authenticateJWT, async (req, res) => {
    try {
      const userId = (req as AuthenticatedRequest).userId;
      const keyId = String(req.params.keyId);
      const apiKeyRepository = createCurrentApiKeyRepository();
      const key = await apiKeyRepository.findById(keyId);
      // Someone else's key answers the same as a missing one.
      if (!key || key.userId !== userId) {
        return res.status(404).json({ error: "API key not found" });
      }
      await apiKeyRepository.delete(keyId);
      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId,
        username: await getAuditUsername(userId),
        action: "delete_api_key",
        resourceType: "api_key",
        resourceId: keyId,
        resourceName: key.name,
        details: JSON.stringify({ own: true }),
        ipAddress,
        userAgent,
        success: true,
      });
      return res.json({ success: true });
    } catch (err) {
      authLogger.error("Failed to revoke own API key", err);
      return res.status(500).json({ error: "Failed to revoke the API key" });
    }
  });

  /**
   * @openapi
   * /users/api-keys:
   *   post:
   *     summary: Create an API key (admin only)
   *     description: Creates a new API key scoped to a specific user. The full token is returned only once.
   *     tags:
   *       - API Keys
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - name
   *               - userId
   *             properties:
   *               name:
   *                 type: string
   *                 description: Human-readable name for the key.
   *               userId:
   *                 type: string
   *                 description: ID of the user this key is scoped to.
   *               expiresAt:
   *                 type: string
   *                 format: date-time
   *                 nullable: true
   *                 description: When the key stops working. Left out means 90 days from now, null means never.
   *               scopes:
   *                 type: array
   *                 items:
   *                   type: string
   *                   enum: [read, operations:read, operations:run, full]
   *                 description: What the key may do. read only allows GET and HEAD requests, the operations scopes allow actions, full has no limits. Left out or null means read.
   *               hostIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *                 description: Hosts the key may act on. Left out means every host its user can reach. Only for keys limited to actions.
   *               autoApprove:
   *                 type: boolean
   *                 description: Run what approval rules would hold for a person. Refusals still apply. Only for keys limited to actions.
   *               allowedAddresses:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: IP addresses and CIDR ranges the key works from. Left out means from anywhere.
   *     responses:
   *       201:
   *         description: API key created. Contains the full token (shown only once).
   *       400:
   *         description: Invalid input.
   *       403:
   *         description: Admin access required.
   *       404:
   *         description: Target user not found.
   *       500:
   *         description: Failed to create API key.
   */
  async function createKey(req: Request, res: Response, self: boolean) {
    try {
      const targetUserId: unknown = self
        ? (req as AuthenticatedRequest).userId
        : req.body.userId;
      const apiKeyRepository = createCurrentApiKeyRepository();
      const userRepository = createCurrentUserRepository();

      // Plugin pages may ask for their own keys, so those only do actions.
      const input = readApiKeyInput(req.body, { actionsOnly: self });
      if (typeof targetUserId !== "string" || !targetUserId.trim()) {
        return res.status(400).json({ error: "userId is required" });
      }
      const targetUser = await userRepository.findById(targetUserId);
      if (!targetUser) {
        return res.status(404).json({ error: "Target user not found" });
      }
      const { scopes, hostIds, allowedAddresses } = input;
      const list = (value: unknown[] | null) =>
        value ? JSON.stringify(value) : null;

      const rawToken = "tmx_" + crypto.randomBytes(32).toString("hex");
      const tokenPrefix = rawToken.substring(0, 12);
      const tokenHash = hashToken(rawToken);
      const keyId = nanoid();
      const now = new Date().toISOString();

      await apiKeyRepository.create({
        id: keyId,
        userId: targetUserId,
        name: input.name,
        tokenHash,
        tokenPrefix,
        createdAt: now,
        expiresAt: input.expiresAt,
        lastUsedAt: null,
        isActive: true,
        scopes: list(scopes),
        hostIds: list(hostIds),
        autoApprove: input.autoApprove,
        allowedAddresses: list(allowedAddresses),
      });

      const actorId = (req as AuthenticatedRequest).userId;
      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId: actorId,
        username: await getAuditUsername(actorId),
        action: "create_api_key",
        resourceType: "api_key",
        resourceId: keyId,
        resourceName: input.name,
        details: JSON.stringify({
          targetUserId,
          targetUsername: targetUser.username,
          scopes,
          hostIds,
          autoApprove: input.autoApprove,
          allowedAddresses,
        }),
        ipAddress,
        userAgent,
        success: true,
      });

      return res.status(201).json({
        ...input,
        id: keyId,
        userId: targetUserId,
        username: targetUser.username,
        tokenPrefix,
        createdAt: now,
        token: rawToken,
      });
    } catch (err) {
      if (err instanceof ApiKeyInputError) {
        return res.status(400).json({ error: err.message, code: err.code });
      }
      authLogger.error("Failed to create API key", err);
      return res.status(500).json({ error: "Failed to create API key" });
    }
  }

  router.post("/api-keys", requireAdmin, (req, res) =>
    createKey(req, res, false),
  );

  /**
   * @openapi
   * /users/api-keys/mine:
   *   post:
   *     summary: Create an action key for yourself (admin only)
   *     description: Makes a key for the signed in admin that can only use actions (operations scopes), optionally held to some hosts. Plugin pages may call this after a click. The full token is returned only once.
   *     tags:
   *       - API Keys
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - name
   *               - scopes
   *             properties:
   *               name:
   *                 type: string
   *               expiresAt:
   *                 type: string
   *                 format: date-time
   *                 nullable: true
   *                 description: When the key stops working. Left out means 90 days from now, null means never.
   *               scopes:
   *                 type: array
   *                 items:
   *                   type: string
   *                   enum: [operations:read, operations:run]
   *               hostIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *                 description: Hosts the key may act on. Left out means every host you can reach.
   *               autoApprove:
   *                 type: boolean
   *                 description: Run what approval rules would hold for a person. Refusals still apply.
   *               allowedAddresses:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: IP addresses and CIDR ranges the key works from. Left out means from anywhere.
   *     responses:
   *       201:
   *         description: API key created. Contains the full token (shown only once).
   *       400:
   *         description: Invalid input, or scopes other than operations.
   *       403:
   *         description: Admin access required.
   *       500:
   *         description: Failed to create API key.
   */
  router.post("/api-keys/mine", requireAdmin, (req, res) =>
    createKey(req, res, true),
  );

  /**
   * @openapi
   * /users/api-keys:
   *   get:
   *     summary: List all API keys (admin only)
   *     description: Returns all API keys with associated usernames. Token hashes are never returned.
   *     tags:
   *       - API Keys
   *     responses:
   *       200:
   *         description: List of API keys.
   *       403:
   *         description: Admin access required.
   *       500:
   *         description: Failed to fetch API keys.
   */
  router.get("/api-keys", requireAdmin, async (req, res) => {
    try {
      const { userId } = req.query;
      const keys = await createCurrentApiKeyRepository().list(
        typeof userId === "string" ? userId : undefined,
      );

      return res.json({ apiKeys: keys });
    } catch (err) {
      authLogger.error("Failed to list API keys", err);
      return res.status(500).json({ error: "Failed to fetch API keys" });
    }
  });

  /**
   * @openapi
   * /users/api-keys/{keyId}:
   *   delete:
   *     summary: Delete an API key (admin only)
   *     description: Permanently deletes an API key. It can no longer be used to authenticate.
   *     tags:
   *       - API Keys
   *     parameters:
   *       - in: path
   *         name: keyId
   *         required: true
   *         schema:
   *           type: string
   *         description: The ID of the API key to delete.
   *     responses:
   *       200:
   *         description: API key deleted.
   *       403:
   *         description: Admin access required.
   *       404:
   *         description: API key not found.
   *       500:
   *         description: Failed to delete API key.
   */
  router.delete("/api-keys/:keyId", requireAdmin, async (req, res) => {
    try {
      const keyId = String(req.params.keyId);
      const apiKeyRepository = createCurrentApiKeyRepository();
      const userRepository = createCurrentUserRepository();

      const deleted = await apiKeyRepository.delete(keyId);
      if (!deleted) {
        return res.status(404).json({ error: "API key not found" });
      }

      const actorId = (req as AuthenticatedRequest).userId;
      const { ipAddress, userAgent } = getRequestMeta(req);
      const actorRecord = actorId
        ? await userRepository.findById(actorId)
        : null;
      await logAudit({
        userId: actorId,
        username: actorRecord?.username ?? actorId,
        action: "delete_api_key",
        resourceType: "api_key",
        resourceId: keyId,
        resourceName: deleted.name,
        ipAddress,
        userAgent,
        success: true,
      });

      return res.json({ success: true });
    } catch (err) {
      authLogger.error("Failed to delete API key", err, {
        keyId: String(req.params.keyId),
      });
      return res.status(500).json({ error: "Failed to delete API key" });
    }
  });
}

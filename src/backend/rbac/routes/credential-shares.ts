import type { Request, Router, Response } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { createCurrentCredentialAccessRepository } from "../../database/repositories/factory.js";
import { databaseLogger } from "../../logging/logger.js";
import { auditChange } from "../audit-change.js";
import { grantCredentialShares } from "../credential-share-grants.js";
import {
  canManageCredentialSharing,
  clampToGrantorExpiry,
  CREDENTIAL_LEVELS,
  expiryFromDuration,
  pruneCredentialGrants,
  type CredentialLevel,
} from "../share-access.js";
import { findMissingTarget, parseShareTargets } from "../share-targets.js";
import { authenticateJWT, permissionManager } from "./guards.js";

export function registerCredentialShareRoutes(router: Router): void {
  /**
   * @openapi
   * /rbac/credential/{id}/share:
   *   post:
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     summary: Share a credential with users or roles
   *     description: Recipients get a copy of the secrets re-encrypted under their own key. "use" lets them attach it to hosts and connect; "manage" also lets them edit and re-share. Owner or a "manage" recipient only.
   *     tags:
   *       - RBAC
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
   *                 description: Users and roles, each with type (user or role) and id
   *               durationHours:
   *                 type: number
   *                 description: Leave out for no end
   *               permissionLevel:
   *                 type: string
   *                 description: use (default) or a higher level
   *     responses:
   *       200:
   *         description: Done.
   */
  router.post(
    "/credential/:id/share",
    authenticateJWT,
    permissionManager.requirePermission("credentials.share"),
    async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const credentialId = parseInt(id, 10);
      const userId = (req as AuthenticatedRequest).userId;
      if (isNaN(credentialId)) {
        return res.status(400).json({ error: "Invalid credential ID" });
      }
      const targets = parseShareTargets(req.body ?? {});
      if (!targets) {
        return res.status(400).json({
          error:
            "targets must be a non-empty array of { type: 'user'|'role', id } entries",
        });
      }
      const { durationHours, permissionLevel = "use" } = req.body ?? {};
      if (!CREDENTIAL_LEVELS.includes(permissionLevel)) {
        return res.status(400).json({
          error: "Invalid permission level",
          validLevels: CREDENTIAL_LEVELS,
        });
      }

      try {
        const sharing = await canManageCredentialSharing(userId, credentialId);
        if (!sharing.allowed || !sharing.ownerId) {
          return res
            .status(403)
            .json({ error: "Not allowed to share this credential" });
        }
        const ownerId = sharing.ownerId;

        const missing = await findMissingTarget(targets);
        if (missing) {
          return res.status(404).json({
            error: `Target ${missing.type} not found`,
            targetId: missing.id,
          });
        }

        const expiresAt = clampToGrantorExpiry(
          expiryFromDuration(durationHours),
          sharing.expiresAt ?? null,
        );
        await grantCredentialShares({
          credentialId,
          ownerId,
          grantedBy: userId,
          targets,
          permissionLevel: permissionLevel as CredentialLevel,
          expiresAt,
        });

        await auditChange(
          req,
          "credential_share",
          { type: "credential", id: credentialId },
          { targets, permissionLevel, expiresAt },
        );

        await pruneCredentialGrants(credentialId);
        res.json({ success: true, permissionLevel, expiresAt });
      } catch (error) {
        databaseLogger.error("Failed to share credential", error, {
          operation: "share_credential",
          credentialId,
          userId,
        });
        res.status(500).json({ error: "Failed to share credential" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/credential/{id}/access:
   *   get:
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     summary: List who a credential is shared with
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: The result.
   */
  router.get(
    "/credential/:id/access",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const id = String(req.params.id);
      const credentialId = parseInt(id, 10);
      if (isNaN(credentialId)) {
        return res.status(400).json({ error: "Invalid credential ID" });
      }
      try {
        const sharing = await canManageCredentialSharing(
          (req as AuthenticatedRequest).userId,
          credentialId,
        );
        if (!sharing.allowed) {
          return res.status(403).json({ error: "Not allowed" });
        }
        res.json({
          access:
            await createCurrentCredentialAccessRepository().listForCredential(
              credentialId,
            ),
        });
      } catch (error) {
        databaseLogger.error("Failed to list credential access", error, {
          operation: "list_credential_access",
          credentialId,
        });
        res.status(500).json({ error: "Failed to list credential access" });
      }
    },
  );

  /**
   * @openapi
   * /rbac/credential/{id}/access/{accessId}:
   *   delete:
   *     parameters:
   *       - in: path
   *         name: accessId
   *         required: true
   *         schema:
   *           type: integer
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     summary: Revoke a credential share (recipients' copies are removed with it)
   *     tags:
   *       - RBAC
   *     responses:
   *       200:
   *         description: Done.
   */
  router.delete(
    "/credential/:id/access/:accessId",
    authenticateJWT,
    async (req: Request, res: Response) => {
      const credentialId = parseInt(String(req.params.id), 10);
      const accessId = parseInt(String(req.params.accessId), 10);
      if (isNaN(credentialId) || isNaN(accessId)) {
        return res.status(400).json({ error: "Invalid ID" });
      }
      try {
        const sharing = await canManageCredentialSharing(
          (req as AuthenticatedRequest).userId,
          credentialId,
        );
        if (!sharing.allowed) {
          return res.status(403).json({ error: "Not allowed" });
        }
        const repository = createCurrentCredentialAccessRepository();
        const grant = await repository.findById(accessId, credentialId);
        if (!grant) {
          return res.status(404).json({ error: "Access grant not found" });
        }
        await repository.revoke(accessId, credentialId);
        await pruneCredentialGrants(credentialId);
        await auditChange(
          req,
          "credential_unshare",
          { type: "credential", id: credentialId },
          grant.userId ? { userId: grant.userId } : { roleId: grant.roleId },
        );
        res.json({ success: true });
      } catch (error) {
        databaseLogger.error("Failed to revoke credential access", error, {
          operation: "revoke_credential_access",
          credentialId,
          accessId,
        });
        res.status(500).json({ error: "Failed to revoke credential access" });
      }
    },
  );
}

import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { createCurrentUserInviteRepository } from "../../database/repositories/factory.js";
import { hashToken } from "../../crypto/token-hash.js";
import { authLogger } from "../../logging/logger.js";
import {
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import {
  actorHas,
  canViewUsers,
  USERS_MANAGE,
} from "../../auth/user-admin-access.js";
import { isAcceptableUsername, USERNAME_RULE_ERROR } from "../username.js";
import {
  acceptInvite,
  createInvite,
  inviterStillMay,
  inviteState,
  parseRoleIds,
} from "../invites.js";
import { param } from "./route-param.js";

export function registerUserInviteRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/invites:
   *   get:
   *     summary: List invite links
   *     description: Needs admin.users.view. Tokens are never shown again.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: Invites, newest first.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to list invites.
   */
  router.get("/invites", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await canViewUsers(actorId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const invites = await createCurrentUserInviteRepository().list();
      res.json({
        invites: invites.map((invite) => ({
          id: invite.id,
          note: invite.note,
          roleIds: parseRoleIds(invite.roleIds),
          makeAdmin: !!invite.makeAdmin,
          maxUses: invite.maxUses,
          uses: invite.uses,
          createdBy: invite.createdByUsername,
          createdAt: invite.createdAt,
          expiresAt: invite.expiresAt,
          revokedAt: invite.revokedAt,
          state: inviteState(invite),
        })),
      });
    } catch (err) {
      authLogger.error("Failed to list invites", err);
      res.status(500).json({ error: "Failed to list invites" });
    }
  });

  /**
   * @openapi
   * /users/invites:
   *   post:
   *     summary: Make an invite link
   *     description: Needs admin.users.manage. The link works even when sign up is off. Only admins can give admin or roles with permissions they don't hold.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: false
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               note:
   *                 type: string
   *               roleIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *               makeAdmin:
   *                 type: boolean
   *               maxUses:
   *                 type: integer
   *                 minimum: 1
   *                 maximum: 100
   *               expiresInHours:
   *                 type: integer
   *                 minimum: 1
   *                 maximum: 720
   *     responses:
   *       200:
   *         description: The invite and its token, shown only this once.
   *       400:
   *         description: Invalid input.
   *       403:
   *         description: Not authorized.
   *       500:
   *         description: Failed to make the invite.
   */
  router.post("/invites", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await actorHas(actorId, USERS_MANAGE))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const result = await createInvite(req, actorId);
      res.status(result.status).json(result.body);
    } catch (err) {
      authLogger.error("Failed to make an invite", err);
      res.status(500).json({ error: "Failed to make the invite" });
    }
  });

  /**
   * @openapi
   * /users/invites/{id}:
   *   delete:
   *     summary: Revoke an invite link
   *     description: Needs admin.users.manage.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Invite revoked.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: Invite not found.
   *       500:
   *         description: Failed to revoke the invite.
   */
  router.delete("/invites/:id", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await actorHas(actorId, USERS_MANAGE))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const invites = createCurrentUserInviteRepository();
      const invite = await invites.findById(param(req, "id"));
      if (!invite) return res.status(404).json({ error: "Invite not found" });
      await invites.revoke(invite.id);
      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId: actorId,
        username: await getAuditUsername(actorId),
        action: "revoke_user_invite",
        resourceType: "invite",
        resourceId: invite.id,
        resourceName: invite.note ?? invite.id,
        ipAddress,
        userAgent,
        success: true,
      });
      res.json({ revoked: true });
    } catch (err) {
      authLogger.error("Failed to revoke an invite", err);
      res.status(500).json({ error: "Failed to revoke the invite" });
    }
  });

  /**
   * @openapi
   * /users/invites/redeem/{token}:
   *   get:
   *     summary: Check an invite link
   *     description: Public. Says only whether the link can still be used.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Whether the invite is usable.
   */
  router.get("/invites/redeem/:token", async (req, res) => {
    try {
      const invite = await createCurrentUserInviteRepository().findByTokenHash(
        hashToken(param(req, "token")),
      );
      let state = invite ? inviteState(invite) : "invalid";
      if (invite && state === "active" && !(await inviterStillMay(invite))) {
        state = "revoked";
      }
      res.json({ valid: state === "active", state });
    } catch (err) {
      authLogger.error("Failed to check an invite", err);
      res.status(500).json({ error: "Failed to check the invite" });
    }
  });

  /**
   * @openapi
   * /users/invites/redeem/{token}/accept:
   *   post:
   *     summary: Make an account from an invite link
   *     description: Public. Works even when sign up is off. The new account gets the invite's roles, then signs in like any other.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: token
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *     responses:
   *       200:
   *         description: Account made.
   *       400:
   *         description: Invalid username or password.
   *       404:
   *         description: The invite can't be used.
   *       409:
   *         description: Username already exists.
   *       500:
   *         description: Failed to make the account.
   */
  router.post("/invites/redeem/:token/accept", async (req, res) => {
    const { username, password } = (req.body ?? {}) as Record<string, unknown>;
    if (
      typeof username !== "string" ||
      !username.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res
        .status(400)
        .json({ error: "Username and password are required" });
    }
    if (!isAcceptableUsername(username)) {
      return res.status(400).json({ error: USERNAME_RULE_ERROR });
    }

    const result = await acceptInvite(
      req,
      param(req, "token"),
      username,
      password,
    );
    res.status(result.status).json(result.body);
  });
}

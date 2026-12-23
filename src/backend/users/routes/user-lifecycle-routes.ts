import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import {
  createCurrentSettingsRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import {
  isUsernameTaken,
  type UserRecord,
} from "../../database/repositories/user-repository.js";
import { authLogger } from "../../logging/logger.js";
import {
  AccountError,
  disableAccount,
  enableAccount,
} from "../../auth/account-lifecycle.js";
import {
  auditSettingChange,
  getAuditUsername,
  getRequestMeta,
  logAudit,
} from "../../audit/audit-logger.js";
import { PermissionManager } from "../../rbac/permission-manager.js";
import { holdIfNeeded, registerHoldKind } from "../../auth/admin-holds.js";
import { answerIfBusy, verifyPassword } from "../../auth/passwords.js";
import { hit } from "../../http/rate-limit.js";
import { canManageAccount } from "../../auth/user-admin-access.js";
import {
  ADMIN_HOST_BYPASS_SETTING,
  adminHostBypassEnabled,
  DISABLED_REASON_ADMIN,
  DISABLED_REASON_PENDING,
  EXTERNAL_SIGNUP_APPROVAL_SETTING,
  externalSignupApprovalRequired,
} from "../../auth/user-access-settings.js";
import { readProfileInput } from "../../auth/profile-input.js";
import { registerUserInviteRoutes } from "./user-invite-routes.js";
import { param } from "./route-param.js";

export { readProfileInput };

const EMAIL_PASSWORD_TRIES = { max: 10, windowMs: 15 * 60 * 1000 };

async function setAdminHostBypass(enabled: boolean): Promise<void> {
  await createCurrentSettingsRepository().set(
    ADMIN_HOST_BYPASS_SETTING,
    enabled ? "true" : "false",
  );
}

registerHoldKind("admin_host_bypass_on", {
  apply: async () => setAdminHostBypass(true),
});

async function saveProfile(
  res: Response,
  userId: string,
  update: { displayName?: string | null; email?: string | null },
): Promise<UserRecord | null> {
  const users = createCurrentUserRepository();
  if (update.email) {
    const holder = await users.findByEmail(update.email);
    if (holder && holder.id !== userId) {
      res.status(409).json({ error: "That email is already in use" });
      return null;
    }
  }
  try {
    const saved = await users.update(userId, update);
    if (!saved) {
      res.status(404).json({ error: "User not found" });
      return null;
    }
    return saved;
  } catch (error) {
    if (isUsernameTaken(error)) {
      res.status(409).json({ error: "That email is already in use" });
      return null;
    }
    throw error;
  }
}

/**
 * Reset codes go to the email address, so a borrowed session must not be
 * able to move it. Answers the request itself when the change can't go on.
 */
async function mayChangeEmail(
  req: Request,
  res: Response,
  userId: string,
  email: string | null | undefined,
): Promise<boolean> {
  if (email === undefined) return true;
  const user = await createCurrentUserRepository().findById(userId);
  if (!user?.passwordHash || (user.email ?? null) === email) return true;
  const password = (req.body as { currentPassword?: unknown }).currentPassword;
  if (typeof password !== "string" || !password) {
    res.status(400).json({
      error: "Enter your password to change your email",
      code: "PASSWORD_REQUIRED",
    });
    return false;
  }
  const wait = hit(`email-password:${userId}`, EMAIL_PASSWORD_TRIES);
  if (wait) {
    res.setHeader("Retry-After", String(wait));
    res
      .status(429)
      .json({ error: "Too many requests. Try again later.", retryAfter: wait });
    return false;
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    res
      .status(400)
      .json({ error: "Incorrect password", code: "WRONG_PASSWORD" });
    return false;
  }
  return true;
}

function profileBody(user: UserRecord) {
  return {
    userId: user.id,
    username: user.username,
    display_name: user.displayName ?? null,
    email: user.email ?? null,
  };
}

export function registerUserLifecycleRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
): void {
  /**
   * @openapi
   * /users/admin-host-bypass:
   *   get:
   *     summary: Get whether admins can open other users' hosts
   *     description: When on, admins can see, open and change every user's hosts and act on their data from the admin panel. Every such use is audited.
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The current setting.
   */
  router.get("/admin-host-bypass", authenticateJWT, (_req, res) => {
    res.json({ enabled: adminHostBypassEnabled() });
  });

  /**
   * @openapi
   * /users/admin-host-bypass:
   *   patch:
   *     summary: Set whether admins can open other users' hosts (admin only)
   *     description: Turning it off takes effect at once. Turning it on waits out the admin cooling-off time when that is set.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Setting saved.
   *       202:
   *         description: Turning it on waits for the cooling-off time.
   *       400:
   *         description: enabled must be true or false.
   *       403:
   *         description: Admin access required.
   *       500:
   *         description: Failed to save the setting.
   */
  router.patch("/admin-host-bypass", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await PermissionManager.getInstance().isAdmin(userId))) {
        return res.status(403).json({ error: "Admin access required" });
      }
      const { enabled } = req.body ?? {};
      if (typeof enabled !== "boolean") {
        return res.status(400).json({ error: "enabled must be true or false" });
      }
      if (
        enabled &&
        !adminHostBypassEnabled() &&
        (await holdIfNeeded(req, res, {
          kind: "admin_host_bypass_on",
          payload: {},
          summary: "let admins open other users' hosts",
          requesterId: userId,
        }))
      ) {
        return;
      }
      await setAdminHostBypass(enabled);
      await auditSettingChange(req, ADMIN_HOST_BYPASS_SETTING, enabled);
      res.json({ enabled });
    } catch (err) {
      authLogger.error("Failed to set the admin host access setting", err);
      res.status(500).json({ error: "Failed to save the setting" });
    }
  });

  /**
   * @openapi
   * /users/external-signup-approval:
   *   get:
   *     summary: Get whether new external accounts need approval
   *     tags:
   *       - Users
   *     responses:
   *       200:
   *         description: The current setting.
   *   patch:
   *     summary: Set whether new external accounts need approval (admin only)
   *     description: When on, someone signing in through SSO or LDAP for the first time gets an account that stays off until an admin approves it.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               enabled:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Setting saved.
   *       400:
   *         description: enabled must be true or false.
   *       403:
   *         description: Admin access required.
   *       500:
   *         description: Failed to save the setting.
   */
  router.get("/external-signup-approval", authenticateJWT, (_req, res) => {
    res.json({ enabled: externalSignupApprovalRequired() });
  });
  router.patch(
    "/external-signup-approval",
    authenticateJWT,
    async (req, res) => {
      const userId = (req as AuthenticatedRequest).userId;
      try {
        if (!(await PermissionManager.getInstance().isAdmin(userId))) {
          return res.status(403).json({ error: "Admin access required" });
        }
        const { enabled } = req.body ?? {};
        if (typeof enabled !== "boolean") {
          return res
            .status(400)
            .json({ error: "enabled must be true or false" });
        }
        await createCurrentSettingsRepository().set(
          EXTERNAL_SIGNUP_APPROVAL_SETTING,
          enabled ? "true" : "false",
        );
        await auditSettingChange(
          req,
          EXTERNAL_SIGNUP_APPROVAL_SETTING,
          enabled,
        );
        res.json({ enabled });
      } catch (err) {
        authLogger.error("Failed to set the signup approval setting", err);
        res.status(500).json({ error: "Failed to save the setting" });
      }
    },
  );

  /**
   * @openapi
   * /users/admin/{userId}/disable:
   *   post:
   *     summary: Turn an account off
   *     description: Signs the user out everywhere, stops their API keys and blocks every login until the account is turned back on. Needs admin.users.manage; only admins can turn off an admin.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Account turned off.
   *       400:
   *         description: You can't turn off your own account or the last admin.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to turn off the account.
   */
  router.post("/admin/:userId/disable", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    const targetId = param(req, "userId");
    try {
      const users = createCurrentUserRepository();
      const target = await users.findById(targetId);
      if (!target) return res.status(404).json({ error: "User not found" });
      if (!(await canManageAccount(actorId, target))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      if (target.id === actorId) {
        return res
          .status(400)
          .json({ error: "You can't turn off your own account" });
      }
      try {
        if (!(await disableAccount(target, DISABLED_REASON_ADMIN))) {
          return res.json({ disabled: true });
        }
      } catch (error) {
        if (error instanceof AccountError && error.code === "last_admin") {
          return res.status(400).json({ error: error.message });
        }
        throw error;
      }

      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId: actorId,
        username: await getAuditUsername(actorId),
        action: "disable_user",
        resourceType: "user",
        resourceId: target.id,
        resourceName: target.username,
        ipAddress,
        userAgent,
        success: true,
      });
      res.json({ disabled: true });
    } catch (err) {
      authLogger.error("Failed to turn off an account", err);
      res.status(500).json({ error: "Failed to turn off the account" });
    }
  });

  /**
   * @openapi
   * /users/admin/{userId}/enable:
   *   post:
   *     summary: Turn an account back on, or approve a waiting one
   *     description: Needs admin.users.manage; only admins can turn an admin back on.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: userId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Account is on.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to turn on the account.
   */
  router.post("/admin/:userId/enable", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    const targetId = param(req, "userId");
    try {
      const users = createCurrentUserRepository();
      const target = await users.findById(targetId);
      if (!target) return res.status(404).json({ error: "User not found" });
      if (!(await canManageAccount(actorId, target))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const wasPending = target.disabledReason === DISABLED_REASON_PENDING;
      if (!(await enableAccount(target))) return res.json({ disabled: false });

      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId: actorId,
        username: await getAuditUsername(actorId),
        action: wasPending ? "approve_user" : "enable_user",
        resourceType: "user",
        resourceId: target.id,
        resourceName: target.username,
        ipAddress,
        userAgent,
        success: true,
      });
      res.json({ disabled: false });
    } catch (err) {
      authLogger.error("Failed to turn on an account", err);
      res.status(500).json({ error: "Failed to turn on the account" });
    }
  });

  /**
   * @openapi
   * /users/me/profile:
   *   patch:
   *     summary: Change your display name or email
   *     description: Changing the email of an account with a password needs currentPassword, because reset codes go to that address.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               displayName:
   *                 type: string
   *                 nullable: true
   *               email:
   *                 type: string
   *                 nullable: true
   *               currentPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: Profile saved.
   *       400:
   *         description: Invalid display name or email, or the password is missing (PASSWORD_REQUIRED) or wrong (WRONG_PASSWORD).
   *       409:
   *         description: The email is already in use.
   *       500:
   *         description: Failed to save the profile.
   */
  router.patch("/me/profile", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    const input = readProfileInput(req.body);
    if ("error" in input) return res.status(400).json({ error: input.error });
    try {
      if (!(await mayChangeEmail(req, res, userId, input.update.email))) return;
      const saved = await saveProfile(res, userId, input.update);
      if (!saved) return;
      res.json(profileBody(saved));
    } catch (err) {
      if (answerIfBusy(res, err)) return;
      authLogger.error("Failed to save a profile", err);
      res.status(500).json({ error: "Failed to save the profile" });
    }
  });

  /**
   * @openapi
   * /users/admin/{userId}/profile:
   *   patch:
   *     summary: Change a user's display name or email
   *     description: Needs admin.users.manage; only admins can change an admin.
   *     tags:
   *       - Users
   *     parameters:
   *       - in: path
   *         name: userId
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
   *               displayName:
   *                 type: string
   *                 nullable: true
   *               email:
   *                 type: string
   *                 nullable: true
   *     responses:
   *       200:
   *         description: Profile saved.
   *       400:
   *         description: Invalid display name or email.
   *       403:
   *         description: Not authorized.
   *       404:
   *         description: User not found.
   *       409:
   *         description: The email is already in use.
   *       500:
   *         description: Failed to save the profile.
   */
  router.patch("/admin/:userId/profile", authenticateJWT, async (req, res) => {
    const actorId = (req as AuthenticatedRequest).userId;
    const input = readProfileInput(req.body);
    if ("error" in input) return res.status(400).json({ error: input.error });
    try {
      const target = await createCurrentUserRepository().findById(
        param(req, "userId"),
      );
      if (!target) return res.status(404).json({ error: "User not found" });
      if (!(await canManageAccount(actorId, target))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const saved = await saveProfile(res, target.id, input.update);
      if (!saved) return;
      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId: actorId,
        username: await getAuditUsername(actorId),
        action: "update_user_profile",
        resourceType: "user",
        resourceId: target.id,
        resourceName: target.username,
        ipAddress,
        userAgent,
        success: true,
      });
      res.json(profileBody(saved));
    } catch (err) {
      authLogger.error("Failed to save a profile", err);
      res.status(500).json({ error: "Failed to save the profile" });
    }
  });

  registerUserInviteRoutes(router, authenticateJWT);
}

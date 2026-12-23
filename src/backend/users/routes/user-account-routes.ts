import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { authLogger } from "../../logging/logger.js";
import { logAudit, getRequestMeta } from "../../audit/audit-logger.js";
import { AuthManager } from "../../auth/auth-manager.js";
import {
  answerIfBusy,
  hashPassword,
  verifyPassword,
} from "../../auth/passwords.js";
import { clearStepUp } from "../../auth/step-up.js";
import { createCurrentUserRepository } from "../../database/repositories/factory.js";
import { findCurrentUser } from "../current-user.js";
import { checkNewPassword } from "../password-rules.js";
import { isNonEmptyString } from "../../utils/values.js";
import { deleteUserAsAdmin } from "../admin-delete-user.js";

const authManager = AuthManager.getInstance();

export function registerChangePasswordRoute(
  router: Router,
  authenticateJWT: RequestHandler,
) {
  /**
   * @openapi
   * /users/change-password:
   *   post:
   *     summary: Change user password
   *     description: Changes the authenticated user's password.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               oldPassword:
   *                 type: string
   *               newPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: Password changed successfully.
   *       400:
   *         description: A password is missing, or the new one breaks a rule.
   *       401:
   *         description: Incorrect current password.
   *       500:
   *         description: Failed to update password and re-encrypt data.
   */
  router.post("/change-password", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    const { oldPassword, newPassword } = req.body;
    authLogger.info("Password change request", {
      operation: "password_change_request",
      userId,
    });

    if (!userId) {
      return res.status(401).json({ error: "User not authenticated" });
    }

    if (!isNonEmptyString(oldPassword) || !isNonEmptyString(newPassword)) {
      return res
        .status(400)
        .json({ error: "Old and new passwords are required." });
    }

    const user = await findCurrentUser(userId);
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    let password_hash: string;
    try {
      if (!(await verifyPassword(oldPassword, user.passwordHash))) {
        authLogger.warn("Password change failed - old password incorrect", {
          operation: "password_change_failed",
          userId,
          reason: "old_password_wrong",
        });
        return res.status(401).json({ error: "Incorrect current password" });
      }
      const problem = await checkNewPassword(newPassword);
      if (problem) return res.status(400).json(problem);
      password_hash = await hashPassword(newPassword);
    } catch (error) {
      if (answerIfBusy(res, error)) return;
      throw error;
    }

    const success = await authManager.changeUserPassword(
      userId,
      oldPassword,
      newPassword,
    );
    if (!success) {
      return res
        .status(500)
        .json({ error: "Failed to update password and re-encrypt data." });
    }

    await createCurrentUserRepository().update(userId, {
      passwordHash: password_hash,
    });

    await authManager.logoutUser(userId);
    clearStepUp(userId);
    authLogger.success("Password changed successfully", {
      operation: "password_change_complete",
      userId,
    });

    const { ipAddress: pwIp, userAgent: pwUa } = getRequestMeta(req);
    await logAudit({
      userId,
      username: user.username ?? userId,
      action: "change_password",
      resourceType: "user",
      resourceId: userId,
      ipAddress: pwIp,
      userAgent: pwUa,
      success: true,
    });

    res.json({
      message: "Password changed successfully. Please log in again.",
    });
  });
}

export function registerDeleteUserRoute(
  router: Router,
  authenticateJWT: RequestHandler,
) {
  /**
   * @openapi
   * /users/delete-user:
   *   delete:
   *     summary: Delete user (admin only)
   *     description: Allows an admin to delete another user and all related data.
   *     tags:
   *       - Users
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               username:
   *                 type: string
   *     responses:
   *       200:
   *         description: User deleted successfully.
   *       400:
   *         description: Username is required or cannot delete yourself.
   *       403:
   *         description: Not authorized or cannot delete last admin.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to delete user.
   */
  router.delete("/delete-user", authenticateJWT, async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    const { username } = req.body;

    if (!isNonEmptyString(username)) {
      return res.status(400).json({ error: "Username is required" });
    }
    try {
      const result = await deleteUserAsAdmin(req, userId, username);
      res.status(result.status).json(result.body);
    } catch (err) {
      authLogger.error("Failed to delete user", err);

      if (err && typeof err === "object" && "code" in err) {
        if (err.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
          res.status(400).json({
            error:
              "Cannot delete user: User has associated data that cannot be removed",
          });
        } else {
          res.status(500).json({ error: "Failed to delete account" });
        }
      } else {
        res.status(500).json({ error: "Failed to delete account" });
      }
    }
  });
}

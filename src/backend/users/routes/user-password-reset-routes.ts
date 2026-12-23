import type { Router } from "express";
import crypto from "crypto";
import { nanoid } from "nanoid";
import { recentActivity } from "../../plugins/activity-provider.js";
import { AuthManager } from "../../auth/auth-manager.js";
import { answerIfBusy, hashPassword } from "../../auth/passwords.js";
import { authLogger } from "../../logging/logger.js";
import { loginRateLimiter } from "../../auth/login-rate-limiter.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentHostSourceRepository,
  createCurrentSettingsRepository,
  createCurrentSshCredentialUsageRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { checkNewPassword } from "../password-rules.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";

interface UserPasswordResetRoutesDeps {
  authManager: AuthManager;
}

// The same answer whether or not the user exists, so it can't be used to find usernames.
const RESET_STARTED =
  "If the user exists, a password reset code has been generated. Check docker logs for the code.";
const BAD_RESET_CODE = "Invalid or expired reset code";

function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

type PasswordResetOutcome =
  | { status: "reset"; dataWiped: false }
  | { status: "reset"; dataWiped: true }
  | { status: "wipe_confirmation_required" };

// Resets a user's password. The DEK is wrapped by the system key, so for any
// user migrated to the v3 wrap this is just a hash update and their data
// survives. Users who never logged in after the encryption upgrade still have
// a password-wrapped DEK that a reset cannot recover; their encrypted data
// must be wiped, which callers have to confirm explicitly.
export async function resetUserPassword(
  authManager: AuthManager,
  options: {
    userId: string;
    username: string;
    newPassword: string;
    confirmDataWipe: boolean;
  },
): Promise<PasswordResetOutcome> {
  const { userId, username, newPassword, confirmDataWipe } = options;
  const passwordHash = await hashPassword(newPassword);
  const userRepository = createCurrentUserRepository();

  if (authManager.isUserUnlocked(userId)) {
    await userRepository.update(userId, { passwordHash });
    await authManager.logoutUser(userId);

    authLogger.success(
      `Password reset (data preserved) for user: ${username}`,
      {
        operation: "password_reset_preserved",
        userId,
        username,
      },
    );
    return { status: "reset", dataWiped: false };
  }

  if (!confirmDataWipe) {
    return { status: "wipe_confirmation_required" };
  }

  await userRepository.update(userId, { passwordHash });

  await createCurrentSshCredentialUsageRepository().deleteByUserId(userId);
  await recentActivity.deleteByUserId(userId);
  await createCurrentHostRepository().deleteByUserId(userId);
  await createCurrentCredentialRepository().deleteByUserId(userId);
  await createCurrentHostSourceRepository().deleteByUserId(userId);
  // A plugin holding this user's data (anything keyed by
  // refUser()) wipes it on this topic, since the user row itself survives.
  pluginEvents.emit(TOPICS.userDataWiped, { userId });

  const { UserKeyManager } = await import("../../crypto/user-keys.js");
  await UserKeyManager.getInstance().rotateUserDEK(userId);
  const { deleteLegacyWraps } =
    await import("../../crypto/migration/dek-migration.js");
  await deleteLegacyWraps(userId);
  await authManager.logoutUser(userId);

  // Same as 2.8, where the wipe took the TOTP secret with it: the user sets
  // up their second factors again after this.
  const { resetUserSecondFactors } =
    await import("../../auth/second-factor-admin.js");
  await resetUserSecondFactors(userId);

  authLogger.warn(
    `Password reset completed for user: ${username}. All encrypted data has been deleted because the old key was unrecoverable.`,
    {
      operation: "password_reset_data_deleted",
      userId,
      username,
    },
  );
  return { status: "reset", dataWiped: true };
}

export function registerUserPasswordResetRoutes(
  router: Router,
  { authManager }: UserPasswordResetRoutesDeps,
): void {
  /**
   * @openapi
   * /users/initiate-reset:
   *   post:
   *     summary: Initiate password reset
   *     description: Initiates the password reset process for a user.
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
   *         description: Password reset code has been generated.
   *       400:
   *         description: Username is required.
   *       403:
   *         description: Password reset not available for external authentication users.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to initiate password reset.
   */
  router.post("/initiate-reset", async (req, res) => {
    try {
      const envVal = process.env.ALLOW_PASSWORD_RESET;
      const allowed =
        envVal !== undefined
          ? envVal.trim().toLowerCase() === "true"
          : await createCurrentSettingsRepository().getBoolean(
              "allow_password_reset",
              true,
            );
      if (!allowed) {
        return res
          .status(403)
          .json({ error: "Password reset is currently disabled" });
      }
    } catch (e) {
      authLogger.warn("Failed to check password reset status", {
        operation: "password_reset_check",
        error: e,
      });
    }

    const { username } = req.body;

    if (!isNonEmptyString(username)) {
      return res.status(400).json({ error: "Username is required" });
    }

    try {
      const user = await createCurrentUserRepository().findByUsername(username);

      if (!user) {
        authLogger.warn(
          `Password reset attempted for non-existent user: ${username}`,
        );
        return res.json({ message: RESET_STARTED });
      }

      if (user.isExternal) {
        return res.json({ message: RESET_STARTED });
      }

      const resetCode = crypto.randomInt(100000, 1000000).toString();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

      await createCurrentSettingsRepository().set(
        `reset_code_${username}`,
        JSON.stringify({
          code: resetCode,
          expiresAt: expiresAt.toISOString(),
        }),
      );

      authLogger.info(
        `Password reset code generated for user ${username}: ${resetCode} (expires at ${expiresAt.toLocaleString()})`,
        { private: true },
      );

      res.json({ message: RESET_STARTED });
    } catch (err) {
      authLogger.error("Failed to initiate password reset", err);
      res.status(500).json({ error: "Failed to initiate password reset" });
    }
  });

  /**
   * @openapi
   * /users/verify-reset-code:
   *   post:
   *     summary: Verify reset code
   *     description: Verifies the password reset code.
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
   *               resetCode:
   *                 type: string
   *     responses:
   *       200:
   *         description: Reset code verified.
   *       400:
   *         description: Invalid or expired reset code.
   *       500:
   *         description: Failed to verify reset code.
   */
  router.post("/verify-reset-code", async (req, res) => {
    const { username, resetCode } = req.body;

    if (!isNonEmptyString(username) || !isNonEmptyString(resetCode)) {
      return res
        .status(400)
        .json({ error: "Username and reset code are required" });
    }

    try {
      const lockStatus = loginRateLimiter.isResetCodeLocked(username);
      if (lockStatus.locked) {
        authLogger.warn(
          "Reset code verification blocked due to rate limiting",
          {
            operation: "reset_code_verify_blocked",
            username,
            remainingTime: lockStatus.remainingTime,
          },
        );
        return res.status(429).json({
          error: `Rate limited: Too many verification attempts. Please wait ${lockStatus.remainingTime} seconds before trying again.`,
          remainingTime: lockStatus.remainingTime,
          code: "RESET_CODE_RATE_LIMITED",
        });
      }

      loginRateLimiter.recordResetCodeAttempt(username);

      const resetDataValue = await createCurrentSettingsRepository().get(
        `reset_code_${username}`,
      );
      if (!resetDataValue) {
        authLogger.warn("Reset code verification failed - no code found", {
          operation: "reset_code_verify_failed",
          username,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
        return res.status(400).json({
          error: BAD_RESET_CODE,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
      }

      const resetData = JSON.parse(resetDataValue);
      const now = new Date();
      const expiresAt = new Date(resetData.expiresAt);

      if (now > expiresAt) {
        await createCurrentSettingsRepository().delete(
          `reset_code_${username}`,
        );
        authLogger.warn("Reset code verification failed - code expired", {
          operation: "reset_code_verify_failed",
          username,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
        return res.status(400).json({
          error: BAD_RESET_CODE,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
      }

      if (resetData.code !== resetCode) {
        authLogger.warn("Reset code verification failed - invalid code", {
          operation: "reset_code_verify_failed",
          username,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
        return res.status(400).json({
          error: BAD_RESET_CODE,
          remainingAttempts:
            loginRateLimiter.getRemainingResetCodeAttempts(username),
        });
      }

      loginRateLimiter.resetResetCodeAttempts(username);

      const tempToken = nanoid();
      const tempTokenExpiry = new Date(Date.now() + 10 * 60 * 1000);

      await createCurrentSettingsRepository().set(
        `temp_reset_token_${username}`,
        JSON.stringify({
          token: tempToken,
          expiresAt: tempTokenExpiry.toISOString(),
        }),
      );

      res.json({ message: "Reset code verified", tempToken });
    } catch (err) {
      authLogger.error("Failed to verify reset code", err);
      res.status(500).json({ error: "Failed to verify reset code" });
    }
  });

  /**
   * @openapi
   * /users/complete-reset:
   *   post:
   *     summary: Complete password reset
   *     description: Completes the password reset process with a new password.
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
   *               tempToken:
   *                 type: string
   *               newPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: Password has been successfully reset.
   *       400:
   *         description: Invalid or expired temporary token.
   *       404:
   *         description: User not found.
   *       500:
   *         description: Failed to complete password reset.
   */
  router.post("/complete-reset", async (req, res) => {
    const { username, tempToken, newPassword } = req.body;

    if (
      !isNonEmptyString(username) ||
      !isNonEmptyString(tempToken) ||
      !isNonEmptyString(newPassword)
    ) {
      return res.status(400).json({
        error: "Username, temporary token, and new password are required",
      });
    }

    try {
      const tempTokenValue = await createCurrentSettingsRepository().get(
        `temp_reset_token_${username}`,
      );
      if (!tempTokenValue) {
        return res.status(400).json({ error: "No temporary token found" });
      }

      const tempTokenData = JSON.parse(tempTokenValue);
      const now = new Date();
      const expiresAt = new Date(tempTokenData.expiresAt);

      if (now > expiresAt) {
        await createCurrentSettingsRepository().delete(
          `temp_reset_token_${username}`,
        );
        return res.status(400).json({ error: "Temporary token has expired" });
      }

      if (tempTokenData.token !== tempToken) {
        return res.status(400).json({ error: "Invalid temporary token" });
      }

      const user = await createCurrentUserRepository().findByUsername(username);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }
      const userId = user.id;

      const problem = await checkNewPassword(newPassword);
      if (problem) return res.status(400).json(problem);

      const outcome = await resetUserPassword(authManager, {
        userId,
        username,
        newPassword,
        confirmDataWipe: req.body?.confirmDataWipe === true,
      });

      if (outcome.status === "wipe_confirmation_required") {
        return res.status(409).json({
          error:
            "This account has not logged in since the encryption upgrade, so its stored data cannot be recovered without the old password. Resetting will permanently delete its hosts, credentials and other saved data.",
          code: "DATA_WIPE_REQUIRED",
        });
      }

      authLogger.success(`Password successfully reset for user: ${username}`);

      const settingsRepository = createCurrentSettingsRepository();
      await settingsRepository.delete(`reset_code_${username}`);
      await settingsRepository.delete(`temp_reset_token_${username}`);

      res.json({
        message: "Password has been successfully reset",
        dataWiped: outcome.dataWiped,
      });
    } catch (err) {
      if (answerIfBusy(res, err)) return;
      authLogger.error("Failed to complete password reset", err);
      res.status(500).json({ error: "Failed to complete password reset" });
    }
  });
}

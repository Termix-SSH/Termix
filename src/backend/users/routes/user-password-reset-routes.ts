import type { RequestHandler, Router } from "express";
import { recentActivity } from "../../plugins/activity-provider.js";
import { AuthManager } from "../../auth/auth-manager.js";
import { answerIfBusy, hashPassword } from "../../auth/passwords.js";
import { authLogger } from "../../logging/logger.js";
import { logAudit, getRequestMeta } from "../../audit/audit-logger.js";
import {
  attemptName,
  loginRateLimiter,
} from "../../auth/login-rate-limiter.js";
import {
  createCurrentCredentialRepository,
  createCurrentHostRepository,
  createCurrentHostSourceRepository,
  createCurrentSharedCredentialSecretsRepository,
  createCurrentSharedHostSecretsRepository,
  createCurrentSshCredentialUsageRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { clearTrash } from "../../trash/trash.js";
import { mailReady } from "../../notify/mail.js";
import { isPasswordResetAllowed } from "../auth-settings.js";
import { checkNewPassword } from "../password-rules.js";
import {
  clearPasswordReset,
  isResetTokenValid,
  redeemResetCode,
  sendResetCode,
} from "../password-reset.js";
import { pluginEvents, TOPICS } from "../../plugins/events.js";
import { isNonEmptyString } from "../../utils/values.js";

interface UserPasswordResetRoutesDeps {
  authManager: AuthManager;
}

// The same answers whether or not the user exists, so they can't be used to
// find usernames. They only tell where this server sends codes.
const CODE_IN_LOG =
  "If the user exists, a password reset code has been generated. Check docker logs for the code.";
const CODE_BY_EMAIL =
  "If the user exists and has an email address, a reset code is on its way. Without an address the code is in the server log.";
const BAD_RESET_CODE = {
  error: "Invalid or expired reset code",
  code: "RESET_CODE_INVALID",
};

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
  await clearTrash(userId);
  // Sealed with the key that is gone. New copies are made on the next use.
  await createCurrentSharedHostSecretsRepository().deleteByTargetUserId(userId);
  await createCurrentSharedCredentialSecretsRepository().deleteByTargetUserId(
    userId,
  );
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

const whenAllowed: RequestHandler = (_req, res, next) => {
  if (isPasswordResetAllowed()) return next();
  res.status(403).json({ error: "Password reset is currently disabled" });
};

export function registerUserPasswordResetRoutes(
  router: Router,
  { authManager }: UserPasswordResetRoutesDeps,
): void {
  /**
   * @openapi
   * /users/initiate-reset:
   *   post:
   *     summary: Initiate password reset
   *     description: Makes a reset code and sends it to the account's email address, or to the server log when SMTP is not set up. The answer is the same for every username.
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
   *         description: Taken. byEmail says whether this server sends codes by email.
   *       400:
   *         description: Username is required.
   *       403:
   *         description: Password reset is turned off.
   */
  router.post("/initiate-reset", whenAllowed, async (req, res) => {
    const { username } = req.body ?? {};
    if (!isNonEmptyString(username)) {
      return res.status(400).json({ error: "Username is required" });
    }

    const byEmail = await mailReady();
    res.json({ message: byEmail ? CODE_BY_EMAIL : CODE_IN_LOG, byEmail });

    // After the answer, so the time it takes says nothing about the user.
    try {
      const user = await createCurrentUserRepository().findByUsername(username);
      if (!user || user.isExternal || user.disabledAt) {
        authLogger.warn("Password reset asked for a name that can't reset", {
          operation: "password_reset_ignored",
          username,
        });
        return;
      }
      await sendResetCode(user);
    } catch (err) {
      authLogger.error("Failed to make a password reset code", err);
    }
  });

  /**
   * @openapi
   * /users/verify-reset-code:
   *   post:
   *     summary: Verify reset code
   *     description: Trades a reset code for a token that sets the new password. A code takes 5 tries and works once.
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
   *         description: Reset code verified. deletesData says whether the reset has to delete the account's saved hosts and credentials.
   *       400:
   *         description: Invalid or expired reset code.
   *       403:
   *         description: Password reset is turned off.
   *       500:
   *         description: Failed to verify reset code.
   */
  router.post("/verify-reset-code", whenAllowed, async (req, res) => {
    const { username, resetCode } = req.body ?? {};

    if (!isNonEmptyString(username) || !isNonEmptyString(resetCode)) {
      return res
        .status(400)
        .json({ error: "Username and reset code are required" });
    }

    try {
      const user = await createCurrentUserRepository().findByUsername(username);
      const triesName = attemptName(username, user?.username);
      const lockStatus = loginRateLimiter.isResetCodeLocked(triesName);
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

      loginRateLimiter.recordResetCodeAttempt(triesName);

      const tempToken = user && (await redeemResetCode(user.id, resetCode));
      if (!user || !tempToken) {
        const remainingAttempts =
          loginRateLimiter.getRemainingResetCodeAttempts(triesName);
        authLogger.warn("Reset code verification failed", {
          operation: "reset_code_verify_failed",
          username,
          remainingAttempts,
        });
        return res.status(400).json({ ...BAD_RESET_CODE, remainingAttempts });
      }

      loginRateLimiter.resetResetCodeAttempts(triesName);
      res.json({
        message: "Reset code verified",
        tempToken,
        deletesData: !authManager.isUserUnlocked(user.id),
      });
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
   *               confirmDataWipe:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Password has been successfully reset.
   *       400:
   *         description: The token is invalid or expired, or the new password breaks a rule.
   *       403:
   *         description: Password reset is turned off.
   *       409:
   *         description: The reset would delete the account's saved data and confirmDataWipe was not set.
   *       500:
   *         description: Failed to complete password reset.
   */
  router.post("/complete-reset", whenAllowed, async (req, res) => {
    const { username, tempToken, newPassword } = req.body ?? {};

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
      const user = await createCurrentUserRepository().findByUsername(username);
      if (!user || !(await isResetTokenValid(user.id, tempToken))) {
        return res.status(400).json(BAD_RESET_CODE);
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

      await clearPasswordReset(userId);
      const { ipAddress, userAgent } = getRequestMeta(req);
      await logAudit({
        userId,
        username,
        action: "reset_password",
        resourceType: "user",
        resourceId: userId,
        resourceName: username,
        details: JSON.stringify({ dataWiped: outcome.dataWiped }),
        ipAddress,
        userAgent,
        success: true,
      });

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

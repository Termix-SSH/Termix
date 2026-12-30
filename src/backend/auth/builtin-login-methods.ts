/**
 * Password login, core's one built-in method. It only proves who the user is;
 * the pipeline does second factors and the session.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { getErrorMessage } from "../utils/error-message.js";
import { authLogger } from "../logging/logger.js";
import { hashPassword, needsRehash, verifyPassword } from "./passwords.js";
import { attemptName, loginRateLimiter } from "./login-rate-limiter.js";
import { isTrustedProxyAuthEnabled } from "./trusted-proxy-auth.js";
import { createCurrentUserRepository } from "../database/repositories/factory.js";
import { getPasswordLoginStatus } from "./core-auth.js";
import { registerLoginMethod, type LoginMethod } from "./registry.js";
import { recordLogin } from "./login-history.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { LoginMethodError, type VerifiedIdentity } from "./types.js";

/**
 * A wrong login takes at least this long. Old bcrypt hashes are slower to
 * check than new ones, and that must not tell which names exist.
 */
const FAILED_LOGIN_MS = 500;

/** Swaps a hash from before 27.1 for a new one. Never fails the login. */
async function upgradeHash(
  user: { id: string; passwordHash: string },
  password: string,
): Promise<void> {
  if (!needsRehash(user.passwordHash)) return;
  try {
    await createCurrentUserRepository().replacePasswordHash(
      user.id,
      user.passwordHash,
      await hashPassword(password),
    );
  } catch (error) {
    authLogger.warn("Failed to update a password hash", {
      operation: "password_rehash",
      userId: user.id,
      error: getErrorMessage(error, "Unknown"),
    });
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Why a password login is refused, for the log only, or null. */
function refusalOf(user: UserRecord | null, isMatch: boolean): string | null {
  if (!user) return "user not found";
  if (user.isExternal && !user.passwordHash?.trim()) {
    return "the account only signs in with its provider";
  }
  return isMatch ? null : "incorrect password";
}

export async function verifyPasswordLogin(request: {
  body: Record<string, unknown>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): Promise<VerifiedIdentity & { rateLimitUsername: string }> {
  if (isTrustedProxyAuthEnabled()) {
    throw new LoginMethodError(
      "Password login is disabled while trusted proxy authentication is enabled",
      403,
    );
  }

  const { username, password } = request.body;
  const clientIp = request.ip || request.socket?.remoteAddress || "unknown";

  if (!nonEmpty(username) || !nonEmpty(password)) {
    throw new LoginMethodError("Invalid username or password", 400);
  }

  const startedAt = Date.now();
  const user = await createCurrentUserRepository().findByUsername(username);
  const triesName = attemptName(username, user?.username);
  if (!(await getPasswordLoginStatus()).allowed) {
    throw new LoginMethodError(
      "Password authentication is currently disabled",
      403,
    );
  }

  const lockStatus = loginRateLimiter.isLocked(clientIp, triesName);
  if (lockStatus.locked) {
    authLogger.warn("Login attempt blocked due to rate limiting", {
      operation: "user_login_blocked",
      username,
      ip: clientIp,
      remainingTime: lockStatus.remainingTime,
    });
    const error = new LoginMethodError(
      "Too many login attempts. Please try again later.",
      429,
    );
    Object.assign(error, { remainingTime: lockStatus.remainingTime });
    throw error;
  }
  // Counted before the slow check, so tries sent at once count as well.
  loginRateLimiter.recordFailedAttempt(clientIp, triesName);

  let isMatch: boolean;
  try {
    isMatch = await verifyPassword(password, user?.passwordHash);
  } catch (error) {
    loginRateLimiter.forgiveAttempt(clientIp, triesName);
    throw error;
  }

  const refusal = refusalOf(user, isMatch);
  if (!user || refusal) {
    // Written before the wait, so it does not show in the time taken.
    if (user && !isMatch) {
      await recordLogin(request as never, user.id, {
        methodId: "password",
        success: false,
        reason: "wrong_password",
      });
    }
    await sleep(Math.max(0, startedAt + FAILED_LOGIN_MS - Date.now()));
    authLogger.warn(`Login failed: ${refusal}`, {
      operation: "user_login",
      username,
      userId: user?.id,
      ip: clientIp,
    });
    throw new LoginMethodError("Invalid username or password", 401);
  }

  loginRateLimiter.forgiveAttempt(clientIp, triesName);
  await upgradeHash(user, password);

  return {
    kind: "user",
    userId: user.id,
    password,
    rememberMe: !!request.body.rememberMe,
    rateLimitUsername: triesName,
  };
}

const passwordLoginMethod: LoginMethod = {
  id: "password",
  pluginId: "core",
  labelKey: "auth.password",
  kind: "form",
  describe: async () => {
    const status = await getPasswordLoginStatus();
    return [{ id: "password", label: "Password", enabled: status.allowed }];
  },
  verify: (request) => verifyPasswordLogin(request as never),
};

let registered = false;

/** Registers core's login methods and factors once. */
export function ensureCoreLoginProviders(): void {
  if (registered) return;
  registered = true;
  registerLoginMethod(passwordLoginMethod);
}

/** Test helper. */
export function resetCoreLoginProvidersForTests(): void {
  registered = false;
}

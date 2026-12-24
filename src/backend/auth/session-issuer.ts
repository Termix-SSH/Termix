/**
 * The one place a login becomes a session: JWT, cookie, response body,
 * audit line and the user_login internal event. Every login method ends here, so
 * they all behave the same way.
 */

import { isExternalAccount } from "./external-account.js";
import type { Request, Response } from "express";
import { AuthManager } from "./auth-manager.js";
import { authLogger } from "../logging/logger.js";
import { loginRateLimiter } from "./login-rate-limiter.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import { parseUserAgent } from "./user-agent-parser.js";
import { recordLogin } from "./login-history.js";
import { emitInternalEvent } from "../hosts/internal-events.js";
import {
  createCurrentRoleRepository,
  createCurrentSettingsRepository,
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import type { ExternalSessionRef } from "./types.js";
import { setAuthCookie } from "./session-cookie.js";
import { appChallengeOf, createAppHandoff } from "./app-handoff.js";

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function isNativeAppRequest(req: Request): boolean {
  return (
    (req.get("User-Agent") || "").startsWith("Termix-Mobile/") ||
    req.get("X-Electron-App") === "true"
  );
}

/** The admin's session length, 24 hours unless changed. */
export async function sessionTimeoutHours(): Promise<number> {
  const value = await createCurrentSettingsRepository().get(
    "session_timeout_hours",
  );
  return value ? parseInt(value, 10) || 24 : 24;
}

/** Cookie lifetime: 30 days when remembered, else session_timeout_hours. */
async function sessionCookieMaxAge(rememberMe: boolean): Promise<number> {
  if (rememberMe) return THIRTY_DAYS_MS;
  return (await sessionTimeoutHours()) * 60 * 60 * 1000;
}

/** Per user, the roles whose shared logins were copied since the start. */
const copiedRoles = new Map<string, string>();

/**
 * Fills in what was shared with a role while this user's or the owner's key
 * could not be opened. Edits and new shares copy by themselves, so one full
 * pass is enough until the user's roles change.
 */
export async function syncSharedCredentialsForUserRoles(
  userId: string,
  operation: string,
): Promise<void> {
  try {
    const roleIds = await createCurrentRoleRepository().listUserRoleIds(userId);
    const roles = [...roleIds].sort((a, b) => a - b).join(",");
    if (copiedRoles.get(userId) === roles) return;
    copiedRoles.delete(userId);

    const { SharedHostSecretsManager } =
      await import("../rbac/shared-host-secrets-manager.js");
    const { SharedCredentialSecretsManager } =
      await import("../rbac/shared-credential-secrets-manager.js");
    const hosts = SharedHostSecretsManager.getInstance();
    const credentials = SharedCredentialSecretsManager.getInstance();
    let complete = true;
    for (const roleId of roleIds) {
      const done = [
        await hosts.snapshotForRoleMember(roleId, userId),
        await credentials.snapshotForRoleMember(roleId, userId),
      ];
      if (done.includes(false)) complete = false;
    }
    if (complete) copiedRoles.set(userId, roles);
  } catch (error) {
    authLogger.warn("Failed to sync role shared host secrets", {
      operation,
      userId,
      error,
    });
  }
}

interface IssueSessionOptions {
  methodId: string;
  rememberMe: boolean;
  /** Username the rate limiter counted attempts under, to clear them. */
  rateLimitUsername?: string;
  externalSession?: ExternalSessionRef | null;
  /** SSO logins keep desktop and mobile apps signed in for 30 days. */
  longLivedForApps?: boolean;
  /** Login policy cap on the session length. */
  maxAgeSeconds?: number | null;
  /** See SECOND_FACTOR_SETUP. */
  restriction?: string | null;
  idleTimeoutSeconds?: number | null;
}

interface IssuedSession {
  token: string;
  maxAge: number;
  body: Record<string, unknown>;
}

/**
 * Mints the JWT and writes the audit line. The caller decides how the token
 * reaches the client: a JSON body with a cookie, or a redirect.
 */
export async function issueSession(
  req: Request,
  user: UserRecord,
  options: IssueSessionOptions,
): Promise<IssuedSession> {
  const authManager = AuthManager.getInstance();
  const deviceInfo = parseUserAgent(req);

  const token = await authManager.generateJWTToken(user.id, {
    rememberMe: options.rememberMe,
    deviceType: deviceInfo.type,
    deviceInfo: deviceInfo.deviceInfo,
    externalSession: options.externalSession ?? null,
    maxAgeSeconds: options.maxAgeSeconds ?? null,
    restriction: options.restriction ?? null,
    idleTimeoutSeconds: options.idleTimeoutSeconds ?? null,
  });

  try {
    await createCurrentUserRepository().update(user.id, {
      lastLoginAt: new Date().toISOString(),
    });
  } catch (error) {
    authLogger.warn("Failed to record the last login time", {
      operation: "last_login_update",
      userId: user.id,
      error,
    });
  }

  if (options.rateLimitUsername) {
    const clientIp = req.ip || req.socket?.remoteAddress || "unknown";
    loginRateLimiter.resetAttempts(clientIp, options.rateLimitUsername);
  }

  const { ipAddress, userAgent } = getRequestMeta(req);
  await logAudit({
    userId: user.id,
    username: user.username,
    action: "login",
    resourceType: "session",
    details: JSON.stringify({ method: options.methodId }),
    ipAddress,
    userAgent,
    success: true,
  });
  await recordLogin(req, user.id, {
    methodId: options.methodId,
    success: true,
  });
  emitInternalEvent("user_login", user.id, undefined, {
    username: user.username,
    ipAddress,
    userAgent,
    methodId: options.methodId,
    deviceType: deviceInfo.type,
    deviceInfo: deviceInfo.deviceInfo,
    restricted: Boolean(options.restriction),
  });

  authLogger.success("User login successful", {
    operation: "user_login_complete",
    userId: user.id,
    username: user.username,
    method: options.methodId,
  });

  let maxAge =
    options.longLivedForApps &&
    (deviceInfo.type === "desktop" || deviceInfo.type === "mobile")
      ? THIRTY_DAYS_MS
      : await sessionCookieMaxAge(options.rememberMe);
  if (options.maxAgeSeconds) {
    maxAge = Math.min(maxAge, options.maxAgeSeconds * 1000);
  }

  const appChallenge = appChallengeOf(req);

  return {
    token,
    maxAge,
    body: {
      success: true,
      is_admin: !!user.isAdmin,
      username: user.username,
      userId: user.id,
      is_external: isExternalAccount(user),
      // Any second factor; the name is what 2.8 clients read.
      totp_enabled: await createCurrentUserAuthRepository().hasSecondFactor(
        user.id,
      ),
      ...(options.restriction ? { restriction: options.restriction } : {}),
      ...(isNativeAppRequest(req) ? { token } : {}),
      ...(appChallenge
        ? { app_code: createAppHandoff(token, appChallenge) }
        : {}),
    },
  };
}

/** Sets the cookie and sends the body. */
export function sendSession(
  req: Request,
  res: Response,
  session: IssuedSession,
): Response {
  const authManager = AuthManager.getInstance();
  return setAuthCookie(
    req,
    res,
    "jwt",
    session.token,
    authManager.getSecureCookieOptions(req, session.maxAge),
  ).json(session.body);
}

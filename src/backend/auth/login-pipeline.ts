/**
 * Every login runs through here:
 *
 *   method -> verified identity -> find or provision the user -> unlock the
 *   data key -> second factors (fail closed) -> session
 *
 * A method never mints a session. It says who the user is and core does the
 * rest, so password, passkey, OIDC, LDAP and any plugin method get the same
 * second factors, the same cookie and the same audit line.
 */

import { DISABLED_REASON_PENDING } from "./user-access-settings.js";
import crypto from "crypto";
import type { PluginSecondFactorPrompt } from "../plugins/sdk/backend.js";
import type { Request, Response } from "express";
import { AuthManager } from "./auth-manager.js";
import { adminAddressRefused } from "../http/allowed-addresses.js";
import { answerIfBusy } from "./passwords.js";
import { loginRateLimiter } from "./login-rate-limiter.js";
import { authLogger } from "../logging/logger.js";
import { parseUserAgent } from "./user-agent-parser.js";
import { logAudit, getRequestMeta } from "../audit/audit-logger.js";
import {
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { ensureCoreLoginProviders } from "./builtin-login-methods.js";
import { isSecondFactorAfterExternalLoginEnabled } from "./core-auth.js";
import { syncProfilePicture } from "./profile-picture.js";
import { findOrProvisionExternalUser } from "./provisioning.js";
import {
  MOBILE_SCHEME,
  createAppHandoff,
  takeAppChallenge,
} from "./app-handoff.js";
import {
  SECOND_FACTOR_SETUP,
  evaluateAuthPolicy,
  hasAuthPolicies,
  requireLoginRules,
} from "./policy.js";
import {
  getLoginMethod,
  getSecondFactor,
  listSecondFactors,
  publicSecondFactor,
  type SecondFactor,
} from "./registry.js";
import {
  isNativeAppRequest,
  issueSession,
  sendSession,
  syncSharedCredentialsForUserRoles,
} from "./session-issuer.js";
import {
  LoginMethodError,
  type PendingLogin,
  type VerifiedIdentity,
} from "./types.js";
import { recordLogin } from "./login-history.js";
import { setAuthCookie, clearAuthCookie } from "./session-cookie.js";
import { onSessionsEnded } from "./session-ended.js";
import { ExpiringMap } from "../utils/expiring-map.js";

const PENDING_TTL_MS = 10 * 60 * 1000;
const PENDING_LOGIN_COOKIE = "termix_pending_login";

const pendingLogins = new ExpiringMap<PendingLogin>(PENDING_TTL_MS);

// Signing a user out everywhere, or a new password, ends half done logins too.
onSessionsEnded(({ userId, sessionId }) => {
  if (sessionId) return;
  for (const pending of pendingLogins.values()) {
    if (!userId || pending.userId === userId) pending.ended = true;
  }
});

function pendingKey(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/** Test helper. */
export function resetPendingLoginsForTests(): void {
  pendingLogins.clear();
}

interface SecondFactorState {
  /** Factors the user must pass, all with an active provider. */
  required: SecondFactor[];
  /** Enrolled in a factor whose plugin is disabled or missing. */
  blocked: { pluginId: string; factorId: string }[];
}

/**
 * Which second factors apply to a user. A factor recorded in
 * user_second_factors whose plugin is not running blocks the login: skipping
 * it would turn "disable the plugin" into "remove everyone's 2FA".
 */
export async function evaluateSecondFactors(
  userId: string,
): Promise<SecondFactorState> {
  ensureCoreLoginProviders();
  const rows =
    await createCurrentUserAuthRepository().listSecondFactors(userId);
  const required = new Map<string, SecondFactor>();
  const blocked: SecondFactorState["blocked"] = [];

  for (const row of rows) {
    const factor = getSecondFactor(row.pluginId, row.factorId);
    if (!factor) {
      blocked.push({ pluginId: row.pluginId, factorId: row.factorId });
      continue;
    }
    required.set(`${factor.pluginId}:${factor.id}`, factor);
  }

  // A factor can also report enrolment itself, for data from before
  // user_second_factors existed.
  for (const factor of listSecondFactors()) {
    const key = `${factor.pluginId}:${factor.id}`;
    if (required.has(key)) continue;
    try {
      if (await factor.isEnrolled(userId)) required.set(key, factor);
    } catch (error) {
      // Unknown is not "not enrolled": the login stops instead of skipping
      // a factor the user may well have.
      blocked.push({ pluginId: factor.pluginId, factorId: factor.id });
      authLogger.warn("Second factor enrolment check failed", {
        operation: "second_factor_enrolment_check",
        factorId: factor.id,
        error,
      });
    }
  }

  return { required: [...required.values()], blocked };
}

/**
 * Whether second factors should even be asked for this login. Off, they only
 * run for password and other local form logins, matching 2.8: the setting
 * governs external methods (SSO, LDAP) alone.
 */
function shouldRunSecondFactors(methodId: string): boolean {
  if (!isExternalMethod(methodId)) return true;
  return isSecondFactorAfterExternalLoginEnabled();
}

function isExternalMethod(methodId: string): boolean {
  ensureCoreLoginProviders();
  return !!getLoginMethod(methodId)?.external;
}

export const TRUST_DEVICE_COOKIE = "termix_trust_device";
const TRUST_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const TRUST_TOKEN_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * The remember-this-device token the server handed out after a full login.
 * Browsers carry it in an HttpOnly cookie; the desktop app, which talks to
 * the server cross-origin without cookies, sends it back as a header.
 */
function readTrustToken(req: Request): string | null {
  const cookies = (req as Request & { cookies?: Record<string, string> })
    .cookies;
  const value =
    cookies?.[TRUST_DEVICE_COOKIE] || req.get("x-termix-trust-token");
  return typeof value === "string" && TRUST_TOKEN_PATTERN.test(value)
    ? value
    : null;
}

export function hashTrustToken(token: string): string {
  return crypto.createHash("sha256").update(`trust-v2|${token}`).digest("hex");
}

async function isTrustedDevice(req: Request, userId: string): Promise<boolean> {
  const token = readTrustToken(req);
  if (!token) return false;
  const fingerprint = hashTrustToken(token);
  const trusted = await AuthManager.getInstance().isTrustedDevice(
    userId,
    fingerprint,
  );
  if (trusted) {
    authLogger.info("Second factor bypassed for trusted device", {
      operation: "totp_bypass",
      userId,
      deviceFingerprint: fingerprint,
    });
  }
  return trusted;
}

type DeviceType = ReturnType<typeof parseUserAgent>["type"];

/**
 * An account that only signs in through SSO or LDAP must keep doing so. A
 * passkey or any other local method would skip the identity provider, so a
 * user disabled there could still get in.
 */
function assertMethodAllowedFor(
  user: Pick<UserRecord, "isExternal" | "passwordHash">,
  identity: VerifiedIdentity,
  methodId: string,
): void {
  if (identity.kind === "external" || !user.isExternal) return;
  if (user.passwordHash && user.passwordHash.trim() !== "") return;
  ensureCoreLoginProviders();
  if (getLoginMethod(methodId)?.external) return;
  throw new LoginMethodError(
    "This account signs in through its identity provider",
    403,
    "external_login_required",
  );
}

/** Refuses an account that is turned off or still waiting for approval. */
export function assertAccountEnabled(user: {
  disabledAt?: string | null;
  disabledReason?: string | null;
}): void {
  if (!user.disabledAt) return;
  if (user.disabledReason === DISABLED_REASON_PENDING) {
    throw new LoginMethodError(
      "Your account is waiting for an admin to approve it",
      403,
      "account_pending",
    );
  }
  throw new LoginMethodError(
    "This account is turned off. Ask an admin to turn it back on.",
    403,
    "account_disabled",
  );
}

/** An admin account limited to some addresses can't sign in from others. */
async function assertAdminAddress(req: Request, userId: string): Promise<void> {
  if (!(await adminAddressRefused(req, userId))) return;
  throw new LoginMethodError(
    "Admin accounts can't sign in from this address",
    403,
    "address_not_allowed",
  );
}

async function resolveUser(identity: VerifiedIdentity): Promise<UserRecord> {
  if (identity.kind === "external") {
    return findOrProvisionExternalUser(identity);
  }
  const user = await createCurrentUserRepository().findById(identity.userId);
  if (!user)
    throw new LoginMethodError("User not found", 404, "user_not_found");
  return user;
}

/**
 * Unlocks the user's data key. A password login migrates and opens the key
 * with the password; everything else uses the server-held wrapping.
 */
async function unlockUser(
  user: UserRecord,
  identity: VerifiedIdentity,
): Promise<void> {
  const authManager = AuthManager.getInstance();

  if (identity.kind === "external" || user.isExternal) {
    try {
      await authManager.authenticateExternalUser(user.id);
    } catch (error) {
      authLogger.error("Failed to set up external user encryption", error, {
        operation: "external_user_encryption_setup_failed",
        userId: user.id,
      });
    }
    return;
  }

  const ok = identity.password
    ? await authManager.authenticateUser(user.id, identity.password)
    : await authManager.unlockWithSystemKey(user.id);
  if (!ok) {
    throw new LoginMethodError(
      identity.password
        ? "Incorrect password"
        : (identity.unlockError ?? "This account could not be unlocked"),
      401,
      "unlock_failed",
    );
  }
}

interface LoginContext {
  methodId: string;
  rememberMe: boolean;
  /** Username the rate limiter counted, cleared on success. */
  rateLimitUsername?: string;
}

type LoginResult =
  | {
      kind: "session";
      token: string;
      maxAge: number;
      body: Record<string, unknown>;
    }
  | {
      kind: "second-factor";
      tempToken: string;
      factors: Array<{
        id: string;
        pluginId: string;
        labelKey: string;
        prompt?: PluginSecondFactorPrompt;
      }>;
      rememberMe: boolean;
    };

/**
 * Takes a verified identity to either a session or a second-factor step.
 * Throws LoginMethodError for anything the user should be told.
 */
export async function runLogin(
  req: Request,
  identity: VerifiedIdentity,
  context: LoginContext,
): Promise<LoginResult> {
  const deviceType = parseUserAgent(req).type;
  const user = await resolveUser(identity);
  try {
    return await loginUser(req, user, deviceType, identity, context);
  } catch (error) {
    if (error instanceof LoginMethodError) {
      await recordLogin(req, user.id, {
        methodId: context.methodId,
        success: false,
        reason: error.code ?? "refused",
      });
    }
    throw error;
  }
}

async function loginUser(
  req: Request,
  user: UserRecord,
  deviceType: DeviceType,
  identity: VerifiedIdentity,
  context: LoginContext,
): Promise<LoginResult> {
  assertAccountEnabled(user);
  assertMethodAllowedFor(user, identity, context.methodId);
  await assertAdminAddress(req, user.id);

  await unlockUser(user, identity);
  if (identity.kind === "external" && identity.picture !== undefined) {
    // Not awaited: a slow or broken provider never holds up the login.
    void syncProfilePicture(user.id, identity.provider, identity.picture);
  }
  if ("password" in identity && identity.password) {
    // A 2.8 key still wrapped by the password only opens here, so this is the
    // first chance to move that user's TOTP secret and channel configs.
    const { runTotpMigration } = await import("../upgrade/totp-migration.js");
    await runTotpMigration(user.id);
    const { runNotificationChannelMigration } =
      await import("../upgrade/notification-channel-migration.js");
    await runNotificationChannelMigration(user.id);
    const { runProtocolAuthMigration } =
      await import("../upgrade/protocol-auth-migration.js");
    await runProtocolAuthMigration(user.id);
  }
  await syncSharedCredentialsForUserRoles(
    user.id,
    `${context.methodId}_role_shared_credentials`,
  );

  await requireLoginRules();
  // A login policy may want a factor where core would skip it, so it always
  // sees the full picture.
  const runFactors = shouldRunSecondFactors(context.methodId);
  const factors =
    runFactors || hasAuthPolicies()
      ? await evaluateSecondFactors(user.id)
      : { required: [], blocked: [] };
  const trusted =
    factors.required.length > 0 || hasAuthPolicies()
      ? await isTrustedDevice(req, user.id)
      : false;
  const policy = await evaluateAuthPolicy({
    userId: user.id,
    methodId: context.methodId,
    external: isExternalMethod(context.methodId),
    deviceType,
    trustedDevice: trusted,
    mfaSatisfied: !!identity.mfaSatisfied,
    secondFactors: listSecondFactors().map((factor) => ({
      id: factor.id,
      pluginId: factor.pluginId,
      enrolled: factors.required.some(
        (required) =>
          required.id === factor.id && required.pluginId === factor.pluginId,
      ),
    })),
  });
  if (!runFactors && !policy.secondFactor) {
    factors.required = [];
    factors.blocked = [];
  }
  const rememberMe = context.rememberMe && policy.allowRememberDevice;
  const skipByDevice =
    trusted && policy.allowRememberDevice && policy.secondFactor !== "always";
  if (factors.blocked.length > 0) {
    authLogger.warn("Login refused: an enrolled second factor is unavailable", {
      operation: "second_factor_unavailable",
      userId: user.id,
      factors: factors.blocked,
    });
    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId: user.id,
      username: user.username,
      action: "login_blocked_second_factor",
      resourceType: "session",
      details: JSON.stringify({ unavailable: factors.blocked }),
      ipAddress,
      userAgent,
      success: false,
      errorMessage: "Enrolled second factor unavailable",
    });
    throw new LoginMethodError(
      "Your account uses a second factor that is not available right now. Contact an admin to reset it.",
      403,
      "second_factor_unavailable",
    );
  }

  const rateLimitUsername =
    context.rateLimitUsername ?? identity.rateLimitUsername;
  const ssoClaims = { externalSession: identity.externalSession ?? null };

  if (factors.required.length > 0 && !identity.mfaSatisfied && !skipByDevice) {
    const tempToken = await AuthManager.getInstance().generateJWTToken(
      user.id,
      { pendingTOTP: true, expiresIn: "10m" },
    );
    pendingLogins.set(pendingKey(tempToken), {
      userId: user.id,
      methodId: context.methodId,
      rememberMe,
      allowRememberDevice: policy.allowRememberDevice,
      maxSessionSeconds: policy.maxSessionSeconds,
      idleTimeoutSeconds: policy.idleTimeoutSeconds,
      rateLimitUsername,
      ...ssoClaims,
    });
    return {
      kind: "second-factor",
      tempToken,
      rememberMe,
      factors: factors.required.map(publicSecondFactor),
    };
  }

  // Required but nothing set up yet: a session that can only set one up.
  const needsSetup =
    !!policy.secondFactor &&
    factors.required.length === 0 &&
    !identity.mfaSatisfied &&
    !skipByDevice;

  const session = await issueSession(req, user, {
    methodId: context.methodId,
    rememberMe,
    rateLimitUsername,
    longLivedForApps:
      identity.kind === "external" && policy.allowRememberDevice,
    maxAgeSeconds: policy.maxSessionSeconds,
    idleTimeoutSeconds: policy.idleTimeoutSeconds,
    restriction: needsSetup ? SECOND_FACTOR_SETUP : null,
    ...ssoClaims,
  });
  return { kind: "session", ...session };
}

/** JSON form of a login result, the shape the login screen expects. */
function secondFactorBody(
  result: Extract<LoginResult, { kind: "second-factor" }>,
): Record<string, unknown> {
  return {
    success: true,
    requires_totp: true,
    requires_second_factor: true,
    temp_token: result.tempToken,
    rememberMe: result.rememberMe,
    second_factors: result.factors,
  };
}

/** Runs a form login and writes the response. */
export async function respondWithLogin(
  req: Request,
  res: Response,
  identity: VerifiedIdentity,
  context: LoginContext,
): Promise<Response> {
  const result = await runLogin(req, identity, context);
  if (result.kind === "second-factor") {
    return res.json(secondFactorBody(result));
  }
  return sendSession(req, res, result);
}

export function sendLoginError(res: Response, error: unknown): Response {
  if (error instanceof LoginMethodError) {
    const remainingTime = (error as { remainingTime?: number }).remainingTime;
    return res.status(error.status).json({
      error: error.message,
      ...(error.code ? { code: error.code } : {}),
      ...(remainingTime !== undefined ? { remainingTime } : {}),
    });
  }
  if (answerIfBusy(res, error)) return res;
  authLogger.error("Login failed", error);
  return res.status(500).json({ error: "Login failed" });
}

interface PendingLoginLookup {
  userId: string;
  token: string;
  pending: PendingLogin;
}

/** Checks a pending token from the body or the redirect cookie. */
export async function readPendingLogin(
  req: Request,
): Promise<PendingLoginLookup | null> {
  const token =
    (typeof req.body?.temp_token === "string" && req.body.temp_token) ||
    (req.cookies?.[PENDING_LOGIN_COOKIE] as string | undefined);
  if (!token) return null;
  const decoded = await AuthManager.getInstance().verifyJWTToken(token);
  if (!decoded || !decoded.pendingTOTP) return null;
  const pending = pendingLogins.get(pendingKey(token));
  if (!pending || pending.ended || pending.userId !== decoded.userId)
    return null;
  return { userId: decoded.userId, token, pending };
}

/** False when another request finished this login first. */
function consumePendingLogin(token: string): boolean {
  return pendingLogins.delete(pendingKey(token));
}

/** The half done login ran out or was used, so it has to start again. */
export function sendStepExpired(res: Response): Response {
  return res
    .status(401)
    .json({ error: "Invalid temporary token", code: "login_step_expired" });
}

/**
 * Finishes a login that stopped for a second factor. The pending token comes
 * from the body, or from the cookie a redirect method set. Without a factor
 * id the user's first required factor answers, for the 2.8 route.
 */
export async function verifySecondFactorAndRespond(
  req: Request,
  res: Response,
  factorId?: string,
): Promise<Response> {
  const lookup = await readPendingLogin(req);
  if (!lookup) {
    return sendStepExpired(res);
  }

  const user = await createCurrentUserRepository().findById(lookup.userId);
  if (!user) return res.status(404).json({ error: "User not found" });
  try {
    assertAccountEnabled(user);
    await assertAdminAddress(req, user.id);
  } catch (error) {
    return sendLoginError(res, error);
  }

  const lockStatus = loginRateLimiter.isTOTPLocked(user.id);
  if (lockStatus.locked) {
    authLogger.warn("Second factor blocked due to rate limiting", {
      operation: "totp_verify_blocked",
      userId: user.id,
      remainingTime: lockStatus.remainingTime,
    });
    return res.status(429).json({
      error: `Rate limited: Too many TOTP verification attempts. Please wait ${lockStatus.remainingTime} seconds before trying again.`,
      remainingTime: lockStatus.remainingTime,
      code: "TOTP_RATE_LIMITED",
    });
  }
  loginRateLimiter.recordFailedTOTPAttempt(user.id);

  const factors = await evaluateSecondFactors(user.id);
  if (factors.blocked.length > 0) {
    return res.status(403).json({
      error:
        "Your account uses a second factor that is not available right now. Contact an admin to reset it.",
      code: "second_factor_unavailable",
    });
  }
  const factor = factorId
    ? factors.required.find((candidate) => candidate.id === factorId)
    : factors.required[0];
  if (!factor) {
    return res
      .status(400)
      .json({ error: "That second factor is not enabled for this user" });
  }

  const result = await factor.verify(user.id, req.body ?? {});
  if (result !== true) {
    if (result && typeof result === "object") {
      return res.status(result.code === "SESSION_EXPIRED" ? 401 : 400).json({
        error: result.error,
        ...(result.code ? { code: result.code } : {}),
      });
    }
    authLogger.warn("Second factor verification failed", {
      operation: "totp_verify_failed",
      userId: user.id,
      factorId: factor.id,
    });
    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId: user.id,
      username: user.username,
      action: "login_second_factor_failed",
      resourceType: "session",
      details: JSON.stringify({ factor: factor.id }),
      ipAddress,
      userAgent,
      success: false,
    });
    await recordLogin(req, user.id, {
      methodId: lookup.pending.methodId,
      success: false,
      reason: "wrong_code",
    });
    return res.status(401).json({
      error: "Invalid TOTP code",
      remainingAttempts: loginRateLimiter.getRemainingTOTPAttempts(user.id),
    });
  }
  if (!consumePendingLogin(lookup.token)) {
    return sendStepExpired(res);
  }
  loginRateLimiter.resetTOTPAttempts(user.id);

  const pending = lookup.pending;
  const allowRemember = pending.allowRememberDevice !== false;
  const rememberMe =
    allowRemember &&
    (typeof req.body?.rememberMe === "boolean"
      ? req.body.rememberMe
      : pending.rememberMe);

  let trustToken: string | null = null;
  if (rememberMe) {
    const deviceInfo = parseUserAgent(req);
    trustToken = crypto.randomBytes(32).toString("hex");
    await AuthManager.getInstance().addTrustedDevice(
      user.id,
      hashTrustToken(trustToken),
      deviceInfo.type,
      deviceInfo.deviceInfo,
    );
    setAuthCookie(
      req,
      res,
      TRUST_DEVICE_COOKIE,
      trustToken,
      AuthManager.getInstance().getSecureCookieOptions(
        req,
        TRUST_TOKEN_MAX_AGE_MS,
      ),
    );
    authLogger.info("Device automatically trusted via Remember Me", {
      operation: "totp_auto_trust",
      userId: user.id,
      deviceType: deviceInfo.type,
    });
  }

  const session = await issueSession(req, user, {
    methodId: pending.methodId,
    rememberMe,
    externalSession: pending.externalSession ?? null,
    maxAgeSeconds: pending.maxSessionSeconds ?? null,
    idleTimeoutSeconds: pending.idleTimeoutSeconds ?? null,
    rateLimitUsername: pending.rateLimitUsername,
  });

  if (trustToken && isNativeAppRequest(req)) {
    session.body.trustToken = trustToken;
  }

  clearAuthCookie(
    req,
    res,
    PENDING_LOGIN_COOKIE,
    AuthManager.getInstance().getClearCookieOptions(req),
  );
  return sendSession(req, res, session);
}

/**
 * Finishes a redirect login (OIDC and friends): back to where the browser
 * came from, with a cookie, or with the token in the URL for the desktop and
 * mobile app callbacks that cannot read one.
 */
export async function respondWithRedirectLogin(
  req: Request,
  res: Response,
  identity: VerifiedIdentity,
  context: LoginContext,
  isTokenCallback: (url: string) => boolean,
): Promise<void> {
  const returnTo = identity.returnTo;
  if (!returnTo) {
    res.status(500).json({ error: "Login method did not say where to return" });
    return;
  }
  const authManager = AuthManager.getInstance();

  let result: LoginResult;
  try {
    result = await runLogin(req, identity, context);
  } catch (error) {
    redirectWithLoginError(res, returnTo, error);
    return;
  }

  const url = new URL(returnTo);
  const tokenCallback = isTokenCallback(returnTo);
  clearAuthCookie(req, res, "jwt", authManager.getClearCookieOptions(req));

  // Another app can claim the mobile scheme, so it only ever gets a code
  // that the app holding the challenge's secret can redeem.
  if (returnTo.startsWith(MOBILE_SCHEME)) {
    const challenge = takeAppChallenge(url);
    if (!challenge) {
      url.searchParams.set("error", "app_update_required");
      res.redirect(url.toString());
      return;
    }
    if (result.kind === "second-factor") {
      url.searchParams.set("second_factor", "1");
      url.searchParams.set(
        "second_factors",
        result.factors.map((factor) => factor.id).join(","),
      );
      url.searchParams.set("temp_token", result.tempToken);
    } else {
      url.searchParams.set("success", "true");
      url.searchParams.set("code", createAppHandoff(result.token, challenge));
    }
    res.redirect(url.toString());
    return;
  }

  if (result.kind === "second-factor") {
    url.searchParams.set("second_factor", "1");
    url.searchParams.set(
      "second_factors",
      result.factors.map((factor) => factor.id).join(","),
    );
    if (tokenCallback) {
      url.searchParams.set("temp_token", result.tempToken);
      res.redirect(url.toString());
      return;
    }
    setAuthCookie(
      req,
      res,
      PENDING_LOGIN_COOKIE,
      result.tempToken,
      authManager.getSecureCookieOptions(req, PENDING_TTL_MS),
    ).redirect(url.toString());
    return;
  }

  url.searchParams.set("success", "true");
  if (tokenCallback) {
    url.searchParams.set("token", result.token);
    res.redirect(url.toString());
    return;
  }
  setAuthCookie(
    req,
    res,
    "jwt",
    result.token,
    authManager.getSecureCookieOptions(req, result.maxAge),
  ).redirect(url.toString());
}

export function redirectWithLoginError(
  res: Response,
  returnTo: string,
  error: unknown,
): void {
  if (!(error instanceof LoginMethodError)) {
    authLogger.error("Redirect login failed", error);
  }
  const url = new URL(returnTo);
  url.searchParams.set(
    "error",
    error instanceof LoginMethodError
      ? (error.code ?? error.message)
      : "OIDC authentication failed",
  );
  res.redirect(url.toString());
}

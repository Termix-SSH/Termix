import {
  HOST_KEY_TOFU_SETTING,
  hostKeyTrustOnFirstUse,
} from "../../hosts/host-key-policy.js";
import { isAcceptableUsername, USERNAME_RULE_ERROR } from "../username.js";
import {
  CREDENTIAL_STORAGE_SETTING,
  credentialStorageAllowed,
} from "../../hosts/credential-storage.js";
import { isExternalAccount } from "../../auth/external-account.js";
import type { AuthenticatedRequest } from "../../../types/index.js";
import express, {
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import bcrypt from "bcryptjs";
import { nanoid } from "nanoid";
import { authLogger } from "../../logging/logger.js";
import { AuthManager } from "../../auth/auth-manager.js";
import { DatabaseSaveTrigger } from "../../database/database-save-trigger.js";
import { parseUserAgent } from "../../auth/user-agent-parser.js";
import { deleteUserAndRelatedData } from "../delete-user-data.js";
import {
  desktopAutoSessionRefusal,
  extractBearerOrCookieToken,
  isNativeTokenExportRequest,
  resolveDesktopAutoSessionUser,
} from "../../auth/desktop-auto-session.js";
import {
  PermissionManager,
  isActiveAdmin,
} from "../../rbac/permission-manager.js";
import { registerUserApiKeyRoutes } from "./user-api-key-routes.js";
import { registerBrandingRoutes } from "../../preferences/branding-routes.js";
import { registerUserSettingsRoutes } from "./user-settings-routes.js";
import { registerTlsRoutes } from "../../tls/tls-routes.js";
import { registerUserSessionRoutes } from "./user-session-routes.js";
import { registerUserSocketTicketRoutes } from "./user-socket-ticket-routes.js";
import { shownIdentity } from "../../sync/shown-identity.js";
import { registerUserExternalAccountRoutes } from "./user-external-account-routes.js";
import { registerUserPasswordResetRoutes } from "./user-password-reset-routes.js";
import { registerUserAdminRoutes } from "./user-admin-routes.js";
import { registerUserLifecycleRoutes } from "./user-lifecycle-routes.js";
import { registerUserDeleteAccountRoutes } from "./user-delete-account-routes.js";
import { registerUserDataAccessRoutes } from "./user-data-access-routes.js";
import {
  listExternalLoginMethods,
  registerAuthRoutes,
} from "../../auth/routes/auth-routes.js";
import { registerAuthCompatRoutes } from "../../auth/routes/auth-compat-routes.js";
import { registerStepUpRoutes } from "../../auth/routes/step-up-routes.js";
import { clearStepUp } from "../../auth/step-up.js";
import {
  auditSettingChange,
  logAudit,
  getRequestMeta,
} from "../../audit/audit-logger.js";
import {
  createCurrentSettingsRepository,
  getCurrentSettingValue,
  createCurrentRoleRepository,
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import {
  isUsernameTaken,
  type UserRecord,
} from "../../database/repositories/user-repository.js";
import {
  getTrustedProxyAuthConfig,
  getTrustedProxySourceAddress,
  isTrustedProxyAddress,
  isTrustedProxyAuthEnabled,
  resolveTrustedProxyRoles,
} from "../../auth/trusted-proxy-auth.js";

import { getPasswordLoginStatus } from "../../auth/core-auth.js";
import {
  ADMIN_HOLD_ENV,
  HoldSettingLocked,
  MAX_HOLD_MINUTES,
  approveHold,
  cancelHold,
  getHoldSettings,
  holdIfNeeded,
  listHolds,
  registerHoldKind,
  updateHoldMinutes,
} from "../../auth/admin-holds.js";
import { verifyPasswordLogin } from "../../auth/builtin-login-methods.js";
import { logoutRedirectFor } from "../../auth/logout-redirect.js";
import { respondWithLogin, sendLoginError } from "../../auth/login-pipeline.js";
import {
  isNativeAppRequest,
  syncSharedCredentialsForUserRoles,
} from "../../auth/session-issuer.js";
import { EXTERNAL_AUTO_PROVISION_KEY } from "../../auth/provisioning.js";
import { evaluateAuthPolicy } from "../../auth/policy.js";
import {
  actorHas,
  canManageAccount,
  USERS_MANAGE,
} from "../../auth/user-admin-access.js";
import { setAuthCookie, clearAuthCookie } from "../../auth/session-cookie.js";

const authManager = AuthManager.getInstance();

const router = express.Router();

router.use((req, res, next) => {
  if (isTrustedProxyAuthEnabled() && req.path.startsWith("/oidc")) {
    return res.status(409).json({
      error: "OIDC is disabled while trusted proxy authentication is enabled",
    });
  }
  next();
});

function isNonEmptyString(val: unknown): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

function isRegistrationAllowed(): boolean {
  const envVal = process.env.ALLOW_REGISTRATION;
  if (envVal !== undefined) return envVal.trim().toLowerCase() === "true";
  try {
    const value = getCurrentSettingValue("allow_registration");
    return value ? value === "true" : true;
  } catch {
    return true;
  }
}

function isPasswordResetAllowed(): boolean {
  const envVal = process.env.ALLOW_PASSWORD_RESET;
  if (envVal !== undefined) return envVal.trim().toLowerCase() === "true";
  try {
    const value = getCurrentSettingValue("allow_password_reset");
    return value ? value === "true" : true;
  } catch {
    return true;
  }
}

async function findCurrentUser(userId: string): Promise<UserRecord | null> {
  return createCurrentUserRepository().findById(userId);
}

async function requireCurrentAdmin(userId: string): Promise<UserRecord | null> {
  const user = await findCurrentUser(userId);
  return isActiveAdmin(user) ? user : null;
}

const authenticateJWT = authManager.createAuthMiddleware();

registerHoldKind("password_login_off", {
  apply: async (_payload, requesterId) => {
    await createCurrentSettingsRepository().set(
      "allow_password_login",
      "false",
    );
    await logAudit({
      userId: requesterId,
      username: (await findCurrentUser(requesterId))?.username ?? requesterId,
      action: "update_auth_setting",
      resourceType: "setting",
      resourceId: "allow_password_login",
      resourceName: "allow_password_login",
      details: JSON.stringify({ value: false, afterWait: true }),
      success: true,
    });
  },
});
const requireAdmin = authManager.createAdminMiddleware();

/**
 * @openapi
 * /users/create:
 *   post:
 *     summary: Create a new user
 *     description: Creates a new user with a username and password.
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
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: User created successfully.
 *       400:
 *         description: Username and password are required.
 *       403:
 *         description: Registration is currently disabled.
 *       409:
 *         description: Username already exists.
 *       500:
 *         description: Failed to create user.
 */
router.post("/create", async (req, res) => {
  if (!isRegistrationAllowed()) {
    return res
      .status(403)
      .json({ error: "Registration is currently disabled" });
  }

  const { username, password } = req.body;
  authLogger.info("User registration attempt", {
    operation: "user_register_attempt",
    username,
  });

  if (!isNonEmptyString(username) || !isNonEmptyString(password)) {
    authLogger.warn(
      "Invalid user creation attempt - missing username or password",
      {
        operation: "user_create",
        hasUsername: !!username,
        hasPassword: !!password,
      },
    );
    return res
      .status(400)
      .json({ error: "Username and password are required" });
  }
  if (!isAcceptableUsername(username)) {
    return res.status(400).json({ error: USERNAME_RULE_ERROR });
  }

  try {
    const userRepository = createCurrentUserRepository();
    const existing = await userRepository.findByUsername(username);
    if (existing) {
      authLogger.warn("Registration failed - username exists", {
        operation: "user_register_failed",
        username,
        reason: "username_exists",
      });
      return res.status(409).json({ error: "Username already exists" });
    }

    const password_hash = await bcrypt.hash(password, 10);
    const id = nanoid();

    const { isFirstUser } = await userRepository.createFirstLocalUser({
      id,
      username,
      passwordHash: password_hash,
    });

    try {
      const defaultRoleName = isFirstUser ? "admin" : "user";
      const assigned = await createCurrentRoleRepository().assignRoleNameToUser(
        {
          userId: id,
          roleName: defaultRoleName,
          grantedBy: id,
        },
      );

      if (!assigned) {
        authLogger.warn("Default role not found during user registration", {
          operation: "assign_default_role",
          userId: id,
          roleName: defaultRoleName,
        });
      }
    } catch (roleError) {
      authLogger.error("Failed to assign default role", roleError, {
        operation: "assign_default_role",
        userId: id,
      });
    }

    try {
      await authManager.registerUser(id, password);
    } catch (encryptionError) {
      await userRepository.delete(id);
      authLogger.error(
        "Failed to setup user encryption, user creation rolled back",
        encryptionError,
        {
          operation: "user_create_encryption_failed",
          userId: id,
        },
      );
      return res.status(500).json({
        error: "Failed to setup user security - user creation cancelled",
      });
    }

    try {
      await DatabaseSaveTrigger.forceSave("user_create_explicit_save");
    } catch (saveError) {
      authLogger.error("Failed to persist user to disk", saveError, {
        operation: "user_create_save_failed",
        userId: id,
      });
    }

    authLogger.success("User registration successful", {
      operation: "user_register_success",
      userId: id,
      username,
      isAdmin: isFirstUser,
    });

    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId: id,
      username,
      action: "create_user",
      resourceType: "user",
      resourceId: id,
      resourceName: username,
      ipAddress,
      userAgent,
      success: true,
    });

    res.json({
      message: "User created",
      is_admin: isFirstUser,
      toast: { type: "success", message: `User created: ${username}` },
    });
  } catch (err) {
    // Lost a race with a concurrent sign-up for the same name.
    if (isUsernameTaken(err)) {
      return res.status(409).json({ error: "Username already exists" });
    }
    authLogger.error("Failed to create user", err);
    res.status(500).json({ error: "Failed to create user" });
  }
});

/**
 * @openapi
 * /users/proxy-login:
 *   post:
 *     summary: Trusted proxy login
 *     description: Signs in the user named by a trusted reverse proxy's headers. Only answers requests from a configured proxy address.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Login successful.
 *       401:
 *         description: Proxy headers missing.
 *       403:
 *         description: Not a trusted proxy, or the user is not allowed.
 *       409:
 *         description: Trusted proxy login conflicts with OIDC or 2FA.
 *       503:
 *         description: Trusted proxy authentication is misconfigured.
 */
router.post("/proxy-login", async (req, res) => {
  let config;
  try {
    config = getTrustedProxyAuthConfig();
  } catch (error) {
    authLogger.error(
      "Invalid trusted proxy authentication configuration",
      error,
    );
    return res
      .status(503)
      .json({ error: "Proxy authentication is misconfigured" });
  }
  if (!config.enabled) return res.json({ enabled: false });

  const sourceAddress = getTrustedProxySourceAddress(req);
  try {
    if (!isTrustedProxyAddress(sourceAddress, config.trustedProxies)) {
      authLogger.warn(
        `Rejected proxy authentication from an untrusted source: ${sourceAddress ?? "unknown"}`,
        {
          operation: "trusted_proxy_auth_rejected",
          sourceAddress,
        },
      );
      return res.status(403).json({ error: "Untrusted authentication proxy" });
    }
  } catch (error) {
    authLogger.error("Invalid trusted proxy allowlist", error);
    return res
      .status(503)
      .json({ error: "Proxy authentication is misconfigured" });
  }

  const usernameValue = req.headers[config.usernameHeader];
  const roleValue = req.headers[config.roleHeader];
  const username = Array.isArray(usernameValue)
    ? usernameValue[0]
    : usernameValue;
  const roleHeader = Array.isArray(roleValue) ? roleValue[0] : roleValue;
  if (!isNonEmptyString(username) || !isNonEmptyString(roleHeader)) {
    return res
      .status(401)
      .json({ error: "Proxy authentication headers are missing" });
  }

  const mappedRoles = resolveTrustedProxyRoles(roleHeader, config.roleMap);
  if (!mappedRoles) {
    return res.status(403).json({ error: "Proxy role is not mapped" });
  }

  try {
    const [externalMethods, userRecord] = await Promise.all([
      listExternalLoginMethods(),
      createCurrentUserRepository().findByUsername(username),
    ]);
    if (externalMethods.length > 0) {
      return res
        .status(409)
        .json({ error: "Proxy authentication cannot be used with OIDC" });
    }
    if (!userRecord) {
      return res.status(403).json({ error: "Proxy user must already exist" });
    }
    if (
      userRecord.isExternal ||
      (await createCurrentUserAuthRepository().hasSecondFactor(userRecord.id))
    ) {
      return res.status(409).json({
        error:
          "Proxy authentication cannot be used with OIDC or second factor users",
      });
    }

    const roleRepository = createCurrentRoleRepository();
    const managedRoles = new Set([...config.roleMap.values()].flat());
    for (const roleName of managedRoles) {
      if (!(await roleRepository.findRoleByName(roleName))) {
        authLogger.error("Trusted proxy role map references a missing role", {
          operation: "trusted_proxy_auth_missing_role",
          roleName,
        });
        return res
          .status(503)
          .json({ error: "Proxy role mapping is misconfigured" });
      }
    }

    const currentRoles = await roleRepository.listUserRoles(userRecord.id);
    const currentNames = new Set(currentRoles.map((role) => role.roleName));
    for (const roleName of mappedRoles) {
      if (!currentNames.has(roleName)) {
        await roleRepository.assignRoleNameToUser({
          userId: userRecord.id,
          roleName,
          grantedBy: userRecord.id,
        });
      }
    }
    for (const role of currentRoles) {
      if (
        managedRoles.has(role.roleName) &&
        !mappedRoles.includes(role.roleName)
      ) {
        await roleRepository.removeRoleFromUser(userRecord.id, role.roleId);
      }
    }
    PermissionManager.getInstance().invalidateUserPermissionCache(
      userRecord.id,
    );

    const deviceInfo = parseUserAgent(req);
    if (
      !(await authManager.unlockWithSystemKey(userRecord.id, deviceInfo.type))
    ) {
      return res
        .status(409)
        .json({ error: "User encryption data is unavailable" });
    }
    await syncSharedCredentialsForUserRoles(
      userRecord.id,
      "trusted_proxy_login_role_shared_credentials",
    );
    // The proxy owns second factors, so only the session length applies.
    const policy = await evaluateAuthPolicy({
      userId: userRecord.id,
      methodId: "proxy",
      external: true,
      deviceType: deviceInfo.type,
      trustedDevice: false,
      mfaSatisfied: false,
      secondFactors: [],
    });
    const token = await authManager.generateJWTToken(userRecord.id, {
      deviceType: deviceInfo.type,
      deviceInfo: deviceInfo.deviceInfo,
      maxAgeSeconds: policy.maxSessionSeconds,
      idleTimeoutSeconds: policy.idleTimeoutSeconds,
    });
    const payload = await authManager.verifyJWTToken(token);
    const { ipAddress, userAgent } = getRequestMeta(req);
    await logAudit({
      userId: userRecord.id,
      username: userRecord.username,
      action: "trusted_proxy_login",
      resourceType: "session",
      ipAddress,
      userAgent,
      success: true,
    });
    authLogger.success("Trusted proxy login successful", {
      operation: "trusted_proxy_login",
      userId: userRecord.id,
      sessionId: payload?.sessionId,
      mappedRoles,
    });

    return setAuthCookie(
      req,
      res,
      "jwt",
      token,
      authManager.getSecureCookieOptions(
        req,
        policy.maxSessionSeconds
          ? Math.min(24 * 60 * 60 * 1000, policy.maxSessionSeconds * 1000)
          : undefined,
      ),
    ).json({
      enabled: true,
      success: true,
      username: userRecord.username,
      userId: userRecord.id,
      is_admin: !!userRecord.isAdmin,
      ...(isNativeAppRequest(req) ? { token } : {}),
    });
  } catch (error) {
    authLogger.error("Trusted proxy login failed", error);
    return res.status(500).json({ error: "Proxy authentication failed" });
  }
});

/**
 * @openapi
 * /users/login:
 *   post:
 *     summary: User login
 *     description: Authenticates a user and returns a JWT.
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
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Login successful.
 *       400:
 *         description: Invalid username or password.
 *       401:
 *         description: Invalid username or password.
 *       403:
 *         description: Password authentication is currently disabled.
 *       429:
 *         description: Too many login attempts.
 *       500:
 *         description: Login failed.
 */
router.post("/login", async (req, res) => {
  authLogger.info("User login request received", {
    operation: "user_login_request",
    username: req.body?.username,
  });
  try {
    const identity = await verifyPasswordLogin(req);
    await respondWithLogin(req, res, identity, {
      methodId: "password",
      rememberMe: !!req.body?.rememberMe,
    });
  } catch (error) {
    sendLoginError(res, error);
  }
});

/**
 * @openapi
 * /users/logout:
 *   post:
 *     summary: User logout
 *     description: Logs out the user and clears the JWT cookie.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Logged out successfully. redirectUrl is set when the login method wants the browser sent on, such as to the identity provider's sign out page.
 *       500:
 *         description: Logout failed.
 */
router.post("/logout", authenticateJWT, async (req, res) => {
  try {
    const authReq = req as AuthenticatedRequest;
    const userId = authReq.userId;
    let redirectUrl: string | null = null;

    if (userId) {
      const sessionId = authReq.sessionId;
      redirectUrl = await logoutRedirectFor(sessionId, req);

      await authManager.logoutUser(userId, sessionId);
      clearStepUp(userId);
      authLogger.info("User logged out", {
        operation: "user_logout",
        userId,
        sessionId,
      });
    }

    return clearAuthCookie(
      req,
      res,
      "jwt",
      authManager.getClearCookieOptions(req),
    ).json({
      success: true,
      message: "Logged out successfully",
      ...(redirectUrl ? { redirectUrl } : {}),
    });
  } catch (err) {
    authLogger.error("Logout failed", err);
    return res.status(500).json({ error: "Logout failed" });
  }
});

/**
 * @openapi
 * /users/me:
 *   get:
 *     summary: Get current user's info
 *     description: Retrieves information about the currently authenticated user.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: User information.
 *       401:
 *         description: Invalid userId or user not found.
 *       500:
 *         description: Failed to get username.
 */
router.get("/me", authenticateJWT, async (req: Request, res: Response) => {
  const userId = (req as AuthenticatedRequest).userId;

  if (!isNonEmptyString(userId)) {
    authLogger.warn("Invalid userId in JWT for /users/me");
    return res.status(401).json({ error: "Invalid userId" });
  }
  try {
    const user = await findCurrentUser(userId);
    if (!user) {
      authLogger.warn(`User not found for /users/me: ${userId}`);
      return res.status(401).json({ error: "User not found" });
    }

    const hasPassword = user.passwordHash && user.passwordHash.trim() !== "";
    const isDualAuth = hasPassword && isExternalAccount(user);
    const shown = await shownIdentity(user);

    res.json({
      userId: user.id,
      username: shown.username,
      is_admin: shown.isAdmin,
      is_external: isExternalAccount(user),
      is_dual_auth: isDualAuth,
      // Any second factor; the name is what 2.8 clients read.
      totp_enabled: await createCurrentUserAuthRepository().hasSecondFactor(
        user.id,
      ),
      linked: shown.linked,
      display_name: user.displayName ?? null,
      email: user.email ?? null,
      // "second-factor-setup" while the login policy wants a factor set up.
      restriction: (req as AuthenticatedRequest).sessionRestriction ?? null,
    });
  } catch (err) {
    authLogger.error("Failed to get username", err);
    res.status(500).json({ error: "Failed to get username" });
  }
});

/**
 * @openapi
 * /users/me/token:
 *   get:
 *     summary: Get current session token
 *     description: Returns the JWT for the currently authenticated native Mobile or Desktop client. Browser sessions cannot export their HTTP-only cookie.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Current session token.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 token:
 *                   type: string
 *       401:
 *         description: Not authenticated.
 *       403:
 *         description: Token export is not available to browser clients.
 */
router.get("/me/token", authenticateJWT, (req: Request, res: Response) => {
  if (!isNativeTokenExportRequest(req)) {
    return res
      .status(403)
      .json({ error: "Token export is limited to native clients" });
  }

  // authenticateJWT accepts either the jwt cookie or an Authorization:
  // Bearer header (see auth-manager.ts's createAuthMiddleware) -- this must
  // check both too, or a request that only carried the header (e.g. the
  // Electron renderer's own axios interceptor, which always attaches a
  // stored localStorage JWT as a Bearer header) would pass authentication
  // here but still get back a null token.
  res.json({ token: extractBearerOrCookieToken(req) ?? null });
});

/**
 * @openapi
 * /users/setup-required:
 *   get:
 *     summary: Check if setup is required
 *     description: Checks if the system requires initial setup (i.e., no users exist).
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Setup status.
 *       500:
 *         description: Failed to check setup status.
 */
router.get("/setup-required", async (req, res) => {
  try {
    const count = await createCurrentUserRepository().countAll();

    res.json({
      setup_required: count === 0,
    });
  } catch (err) {
    authLogger.error("Failed to check setup status", err);
    res.status(500).json({ error: "Failed to check setup status" });
  }
});

/**
 * @openapi
 * /users/internal/auto-session:
 *   post:
 *     summary: Mint a session for the sole local desktop user
 *     description: Used by the Electron desktop app to skip the login form entirely when running standalone against the embedded local backend. Only available over loopback. Logs in as the sole local user regardless of its credentials; if the local database has more than one user (e.g. repeated manual registration), deterministically logs in as the admin account, or the earliest-registered account if none is admin -- a login form must never appear for the local backend under any circumstance. Only declines if zero local users exist at all, which normal desktop provisioning never produces. Provisions the resolved user's data-encryption key if missing before minting the session, matching every other login path -- self-heals an account that previously ended up with a valid session but no usable encryption key.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Session created.
 *       403:
 *         description: Forbidden, or no local users exist.
 *       500:
 *         description: Failed to create session.
 */
router.post("/internal/auto-session", async (req, res) => {
  try {
    const refusal = desktopAutoSessionRefusal(req);
    if (refusal) {
      authLogger.warn("Refused a desktop auto-session request", {
        source: req.ip,
        reason: refusal,
      });
      return res.status(403).json({ error: "Forbidden" });
    }

    const userRepository = createCurrentUserRepository();
    const allUsers = await userRepository.listAll();
    const { getSavedActiveUserId } = await import("../../sync/accounts.js");
    const userRecord = resolveDesktopAutoSessionUser(
      allUsers,
      await getSavedActiveUserId(),
    );
    if (!userRecord) {
      return res.status(403).json({
        error: "No local users exist",
      });
    }
    await authManager.registerUser(userRecord.id);
    const existingToken = extractBearerOrCookieToken(req);
    if (existingToken) {
      const existingPayload = await authManager.verifyJWTToken(existingToken);
      if (existingPayload?.userId === userRecord.id) {
        const shownNow = await shownIdentity(userRecord);
        return res.json({
          success: true,
          is_admin: shownNow.isAdmin,
          username: shownNow.username,
          token: existingToken,
        });
      }
    }

    const token = await authManager.generateJWTToken(userRecord.id, {
      deviceType: "desktop",
      deviceInfo: "Termix Desktop (local)",
      rememberMe: true,
    });

    const shown = await shownIdentity(userRecord);
    const response = {
      success: true,
      is_admin: shown.isAdmin,
      username: shown.username,
      token,
    };

    return setAuthCookie(
      req,
      res,
      "jwt",
      token,
      authManager.getSecureCookieOptions(req, 30 * 24 * 60 * 60 * 1000),
    ).json(response);
  } catch (err) {
    authLogger.error("Failed to create auto-session", err);
    res.status(500).json({ error: "Failed to create auto-session" });
  }
});

/**
 * @openapi
 * /users/count:
 *   get:
 *     summary: Count users
 *     description: Returns the total number of users in the system.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: User count.
 *       403:
 *         description: Admin access required.
 *       500:
 *         description: Failed to count users.
 */
router.get("/count", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Admin access required" });
    }

    const count = await createCurrentUserRepository().countAll();
    res.json({ count });
  } catch (err) {
    authLogger.error("Failed to count users", err);
    res.status(500).json({ error: "Failed to count users" });
  }
});

/**
 * @openapi
 * /users/db-health:
 *   get:
 *     summary: Database health check
 *     description: Checks if the database is accessible.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Database is accessible.
 *       500:
 *         description: Database not accessible.
 */
router.get("/db-health", requireAdmin, async (req, res) => {
  try {
    await createCurrentUserRepository().countAll();
    res.json({ status: "ok" });
  } catch (err) {
    authLogger.error("DB health check failed", err);
    res.status(500).json({ error: "Database not accessible" });
  }
});

/**
 * @openapi
 * /users/registration-allowed:
 *   get:
 *     summary: Get registration status
 *     description: Checks if user registration is currently allowed.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Registration status.
 *       500:
 *         description: Failed to get registration allowed status.
 */
router.get("/registration-allowed", async (req, res) => {
  try {
    res.json({ allowed: isRegistrationAllowed() });
  } catch (err) {
    authLogger.error("Failed to get registration allowed", err);
    res.status(500).json({ error: "Failed to get registration allowed" });
  }
});

/**
 * @openapi
 * /users/registration-allowed:
 *   patch:
 *     summary: Set registration status
 *     description: Enables or disables user registration.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               allowed:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Registration status updated.
 *       400:
 *         description: Invalid value for allowed.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set registration allowed status.
 */
router.patch("/registration-allowed", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { allowed } = req.body;
    if (typeof allowed !== "boolean") {
      return res.status(400).json({ error: "Invalid value for allowed" });
    }
    await createCurrentSettingsRepository().set(
      "allow_registration",
      allowed ? "true" : "false",
    );
    await auditSettingChange(req, "allow_registration", allowed);
    res.json({ allowed });
  } catch (err) {
    authLogger.error("Failed to set registration allowed", err);
    res.status(500).json({ error: "Failed to set registration allowed" });
  }
});

/**
 * @openapi
 * /users/external-auto-provision:
 *   get:
 *     summary: Get the external account auto-create setting
 *     description: Whether a new account is created the first time someone signs in through an external login (SSO, LDAP or any login plugin).
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Auto-create setting.
 */
const getExternalAutoProvision: RequestHandler = async (_req, res) => {
  try {
    res.json({
      enabled: await createCurrentSettingsRepository().getBoolean(
        EXTERNAL_AUTO_PROVISION_KEY,
        false,
      ),
    });
  } catch (err) {
    authLogger.error("Failed to get external auto-provision setting", err);
    res
      .status(500)
      .json({ error: "Failed to get external auto-provision setting" });
  }
};

/**
 * @openapi
 * /users/external-auto-provision:
 *   patch:
 *     summary: Set the external account auto-create setting
 *     description: Enables or disables creating an account on first external sign-in.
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
 *         description: Setting updated.
 *       400:
 *         description: Invalid value for enabled.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to save the setting.
 */
const setExternalAutoProvision: RequestHandler = async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { enabled } = req.body;
    if (typeof enabled !== "boolean") {
      return res.status(400).json({ error: "Invalid value for enabled" });
    }
    await createCurrentSettingsRepository().set(
      EXTERNAL_AUTO_PROVISION_KEY,
      enabled ? "true" : "false",
    );
    await auditSettingChange(req, EXTERNAL_AUTO_PROVISION_KEY, enabled);
    res.json({ enabled });
  } catch (err) {
    authLogger.error("Failed to set external auto-provision", err);
    res.status(500).json({ error: "Failed to set external auto-provision" });
  }
};

router.get("/external-auto-provision", getExternalAutoProvision);
router.patch(
  "/external-auto-provision",
  authenticateJWT,
  setExternalAutoProvision,
);

/**
 * @openapi
 * /users/second-factor-after-external-login:
 *   get:
 *     summary: Get the external-login second-factor setting
 *     description: Whether an enrolled second factor is asked for after an external login method (SSO, LDAP), in addition to password and other local logins.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: External-login second-factor setting.
 */
router.get("/second-factor-after-external-login", async (_req, res) => {
  try {
    res.json({
      enabled: await createCurrentSettingsRepository().getBoolean(
        "second_factor_after_external_login",
        false,
      ),
    });
  } catch (err) {
    authLogger.error(
      "Failed to get second-factor-after-external-login setting",
      err,
    );
    res.status(500).json({
      error: "Failed to get second-factor-after-external-login setting",
    });
  }
});

/**
 * @openapi
 * /users/second-factor-after-external-login:
 *   patch:
 *     summary: Set the external-login second-factor setting
 *     description: Enables or disables asking for an enrolled second factor after an external login method (SSO, LDAP).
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
 *         description: External-login second-factor setting updated.
 *       400:
 *         description: Invalid value for enabled.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set second-factor-after-external-login setting.
 */
router.patch(
  "/second-factor-after-external-login",
  authenticateJWT,
  async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      const user = await requireCurrentAdmin(userId);
      if (!user) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const { enabled } = req.body;
      if (typeof enabled !== "boolean") {
        return res.status(400).json({ error: "Invalid value for enabled" });
      }
      await createCurrentSettingsRepository().set(
        "second_factor_after_external_login",
        enabled ? "true" : "false",
      );
      await auditSettingChange(
        req,
        "second_factor_after_external_login",
        enabled,
      );
      res.json({ enabled });
    } catch (err) {
      authLogger.error(
        "Failed to set second-factor-after-external-login setting",
        err,
      );
      res.status(500).json({
        error: "Failed to set second-factor-after-external-login setting",
      });
    }
  },
);

/**
 * @openapi
 * /users/credential-storage:
 *   get:
 *     summary: Get the credential storage setting
 *     description: Whether passwords and private keys can be saved on hosts and credentials on this server.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Credential storage setting.
 *       401:
 *         description: Not signed in.
 */
router.get("/credential-storage", authenticateJWT, (_req, res) => {
  res.json({ enabled: credentialStorageAllowed() });
});

/**
 * @openapi
 * /users/credential-storage:
 *   patch:
 *     summary: Set the credential storage setting
 *     description: Turns saving passwords and private keys on or off for everyone. Logins already saved stay until they are removed.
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
 *         description: Credential storage setting updated.
 *       400:
 *         description: Invalid value for enabled.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set the credential storage setting.
 */
router.patch("/credential-storage", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { enabled } = req.body;
    if (typeof enabled !== "boolean") {
      return res.status(400).json({ error: "Invalid value for enabled" });
    }
    await createCurrentSettingsRepository().set(
      CREDENTIAL_STORAGE_SETTING,
      enabled ? "true" : "false",
    );
    await auditSettingChange(req, CREDENTIAL_STORAGE_SETTING, enabled);
    res.json({ enabled });
  } catch (err) {
    authLogger.error("Failed to set the credential storage setting", err);
    res
      .status(500)
      .json({ error: "Failed to set the credential storage setting" });
  }
});

/**
 * @openapi
 * /users/host-key-policy:
 *   get:
 *     summary: Get the host key trust setting
 *     description: Whether connections with nobody to confirm a host key (plugins, schedules, the API) may trust and save a host's first key.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Host key trust setting.
 *       401:
 *         description: Not signed in.
 */
router.get("/host-key-policy", authenticateJWT, (_req, res) => {
  res.json({ trustOnFirstUse: hostKeyTrustOnFirstUse() });
});

/**
 * @openapi
 * /users/host-key-policy:
 *   patch:
 *     summary: Set the host key trust setting
 *     description: When on, a host's first key is saved without a prompt when nobody can confirm it, and the event is audited. When off, such connections are refused until someone trusts the key from a terminal.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               trustOnFirstUse:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Host key trust setting updated.
 *       400:
 *         description: Invalid value for trustOnFirstUse.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set the host key trust setting.
 */
router.patch("/host-key-policy", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { trustOnFirstUse } = req.body;
    if (typeof trustOnFirstUse !== "boolean") {
      return res
        .status(400)
        .json({ error: "Invalid value for trustOnFirstUse" });
    }
    await createCurrentSettingsRepository().set(
      HOST_KEY_TOFU_SETTING,
      trustOnFirstUse ? "true" : "false",
    );
    await auditSettingChange(req, HOST_KEY_TOFU_SETTING, trustOnFirstUse);
    res.json({ trustOnFirstUse });
  } catch (err) {
    authLogger.error("Failed to set the host key trust setting", err);
    res.status(500).json({ error: "Failed to set the host key trust setting" });
  }
});

/**
 * @openapi
 * /users/password-login-allowed:
 *   get:
 *     summary: Get password login status
 *     description: Checks if password-based login is currently allowed.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Password login status.
 *       500:
 *         description: Failed to get password login allowed status.
 */
router.get("/password-login-allowed", async (req, res) => {
  try {
    const status = await getPasswordLoginStatus();
    res.json({ allowed: status.allowed, forced: status.forced });
  } catch (err) {
    authLogger.error("Failed to get password login allowed", err);
    res.status(500).json({ error: "Failed to get password login allowed" });
  }
});

/**
 * @openapi
 * /users/password-login-allowed:
 *   patch:
 *     summary: Set password login status
 *     description: Enables or disables password-based login.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               allowed:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Password login status updated.
 *       400:
 *         description: Invalid value for allowed.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set password login allowed status.
 */
router.patch("/password-login-allowed", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { allowed } = req.body;
    if (typeof allowed !== "boolean") {
      return res.status(400).json({ error: "Invalid value for allowed" });
    }
    if (!allowed) {
      const secondFactorUsers =
        await createCurrentUserAuthRepository().countUsersWithSecondFactors();
      if (secondFactorUsers > 0) {
        return res.status(409).json({
          error:
            "Cannot disable password login while 2FA is enabled for one or more users. Disable 2FA first.",
        });
      }
      if (
        await holdIfNeeded(req, res, {
          kind: "password_login_off",
          payload: {},
          summary: "turn off password login",
          requesterId: userId,
        })
      ) {
        return;
      }
    }
    await createCurrentSettingsRepository().set(
      "allow_password_login",
      allowed ? "true" : "false",
    );
    await auditSettingChange(req, "allow_password_login", allowed);
    res.json({ allowed });
  } catch (err) {
    authLogger.error("Failed to set password login allowed", err);
    res.status(500).json({ error: "Failed to set password login allowed" });
  }
});

/**
 * @openapi
 * /users/password-reset-allowed:
 *   get:
 *     summary: Get password reset status
 *     description: Checks if password reset is currently allowed.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Password reset status.
 *       500:
 *         description: Failed to get password reset allowed status.
 */
router.get("/password-reset-allowed", async (req, res) => {
  try {
    res.json({ allowed: isPasswordResetAllowed() });
  } catch (err) {
    authLogger.error("Failed to get password reset allowed", err);
    res.status(500).json({ error: "Failed to get password reset allowed" });
  }
});

/**
 * @openapi
 * /users/password-reset-allowed:
 *   patch:
 *     summary: Set password reset status
 *     description: Enables or disables password reset.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               allowed:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Password reset status updated.
 *       400:
 *         description: Invalid value for allowed.
 *       403:
 *         description: Not authorized.
 *       500:
 *         description: Failed to set password reset allowed status.
 */
router.patch("/password-reset-allowed", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    const user = await requireCurrentAdmin(userId);
    if (!user) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const { allowed } = req.body;
    if (typeof allowed !== "boolean") {
      return res.status(400).json({ error: "Invalid value for allowed" });
    }
    await createCurrentSettingsRepository().set(
      "allow_password_reset",
      allowed ? "true" : "false",
    );
    await auditSettingChange(req, "allow_password_reset", allowed);
    res.json({ allowed });
  } catch (err) {
    authLogger.error("Failed to set password reset allowed", err);
    res.status(500).json({ error: "Failed to set password reset allowed" });
  }
});

registerUserDeleteAccountRoutes(router, authenticateJWT);

registerUserPasswordResetRoutes(router, { authManager });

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
 *         description: Old and new passwords are required.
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

  if (!oldPassword || !newPassword) {
    return res
      .status(400)
      .json({ error: "Old and new passwords are required." });
  }

  const user = await findCurrentUser(userId);
  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }

  const isMatch = await bcrypt.compare(oldPassword, user.passwordHash);
  if (!isMatch) {
    authLogger.warn("Password change failed - old password incorrect", {
      operation: "password_change_failed",
      userId,
      reason: "old_password_wrong",
    });
    return res.status(401).json({ error: "Incorrect current password" });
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

  const password_hash = await bcrypt.hash(newPassword, 10);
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

  res.json({ message: "Password changed successfully. Please log in again." });
});

registerUserAdminRoutes(router, authenticateJWT);
registerUserLifecycleRoutes(router, authenticateJWT);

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
    const userRepository = createCurrentUserRepository();
    const adminUser = await userRepository.findById(userId);
    if (!adminUser || !(await actorHas(userId, USERS_MANAGE))) {
      return res.status(403).json({ error: "Not authorized" });
    }

    if (adminUser.username === username) {
      return res.status(400).json({ error: "Cannot delete your own account" });
    }

    const targetUser = await userRepository.findByUsername(username);
    if (!targetUser) {
      return res.status(404).json({ error: "User not found" });
    }
    if (!(await canManageAccount(userId, targetUser))) {
      return res.status(403).json({ error: "Not authorized" });
    }

    if (targetUser.isAdmin) {
      if ((await userRepository.countAdmins()) <= 1) {
        return res
          .status(403)
          .json({ error: "Cannot delete the last admin user" });
      }
    }

    const targetUserId = targetUser.id;

    // Inherit rather than drop: the deleting admin takes over the hosts and
    // credentials unless another successor is named; "none" discards them.
    const { successorUserId: requestedSuccessor } = req.body ?? {};
    // Someone with a delegated role must not inherit, and so decrypt, the
    // account's hosts and credentials.
    const actorIsAdmin = isActiveAdmin(adminUser);
    if (!actorIsAdmin && requestedSuccessor === undefined) {
      return res.status(400).json({
        error: "Choose who gets this user's hosts and credentials",
        code: "SUCCESSOR_REQUIRED",
      });
    }
    if (!actorIsAdmin && requestedSuccessor === userId) {
      return res.status(400).json({ error: "Invalid successor user" });
    }
    let successorUserId: string | undefined = userId;
    if (requestedSuccessor === "none") {
      successorUserId = undefined;
    } else if (isNonEmptyString(requestedSuccessor)) {
      const successor = await userRepository.findById(requestedSuccessor);
      if (!successor || successor.id === targetUserId) {
        return res.status(400).json({ error: "Invalid successor user" });
      }
      successorUserId = successor.id;
    }

    await deleteUserAndRelatedData(targetUserId, { successorUserId });

    authLogger.warn("User account deleted by admin", {
      operation: "admin_delete_user",
      adminId: userId,
      targetUserId,
      targetUsername: username,
    });

    const { ipAddress: deleteIp, userAgent: deleteUa } = getRequestMeta(req);
    await logAudit({
      userId,
      username: adminUser.username ?? userId,
      action: "delete_user",
      resourceType: "user",
      resourceId: targetUserId,
      resourceName: username,
      ipAddress: deleteIp,
      userAgent: deleteUa,
      success: true,
    });

    res.json({ message: `User ${username} deleted successfully` });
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

registerUserDataAccessRoutes(router, {
  authenticateJWT,
  authManager,
});

/**
 * @openapi
 * /users/admin-holds/settings:
 *   get:
 *     summary: Get the admin wait setting (admin only)
 *     description: How long dangerous admin changes wait on a server with two or more admins. 0 means off.
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Minutes, whether the server forces it, the admin count and whether changes wait right now.
 *       403:
 *         description: Not authorized.
 */
router.get("/admin-holds/settings", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    if (!(await requireCurrentAdmin(userId))) {
      return res.status(403).json({ error: "Not authorized" });
    }
    res.json({ ...(await getHoldSettings()), envName: ADMIN_HOLD_ENV });
  } catch (err) {
    authLogger.error("Failed to read the admin wait setting", err);
    res.status(500).json({ error: "Failed to read the admin wait setting" });
  }
});

/**
 * @openapi
 * /users/admin-holds/settings:
 *   put:
 *     summary: Set the admin wait (admin only)
 *     description: Turning it on or making it longer applies at once. Turning it off or making it shorter waits out the current time first.
 *     tags:
 *       - Users
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               minutes:
 *                 type: integer
 *                 description: 0 turns it off.
 *     responses:
 *       200:
 *         description: Saved.
 *       202:
 *         description: The change waits for the other admins.
 *       400:
 *         description: Invalid minutes.
 *       403:
 *         description: Not authorized.
 *       409:
 *         description: Set on the server with an environment variable.
 */
router.put("/admin-holds/settings", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    if (!(await requireCurrentAdmin(userId))) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const minutes = req.body?.minutes;
    if (
      typeof minutes !== "number" ||
      !Number.isInteger(minutes) ||
      minutes < 0 ||
      minutes > MAX_HOLD_MINUTES
    ) {
      return res.status(400).json({ error: "Invalid minutes" });
    }
    const result = await updateHoldMinutes(minutes, userId, req);
    res.status(result.held ? 202 : 200).json(result);
  } catch (err) {
    if (err instanceof HoldSettingLocked) {
      return res.status(409).json({ error: err.message, code: "SET_BY_ENV" });
    }
    authLogger.error("Failed to save the admin wait setting", err);
    res.status(500).json({ error: "Failed to save the admin wait setting" });
  }
});

/**
 * @openapi
 * /users/admin-holds:
 *   get:
 *     summary: List waiting and past admin changes (admin only)
 *     tags:
 *       - Users
 *     responses:
 *       200:
 *         description: Newest first.
 *       403:
 *         description: Not authorized.
 */
router.get("/admin-holds", authenticateJWT, async (req, res) => {
  const userId = (req as AuthenticatedRequest).userId;
  try {
    if (!(await requireCurrentAdmin(userId))) {
      return res.status(403).json({ error: "Not authorized" });
    }
    res.json({ holds: await listHolds() });
  } catch (err) {
    authLogger.error("Failed to list admin changes", err);
    res.status(500).json({ error: "Failed to list admin changes" });
  }
});

/**
 * @openapi
 * /users/admin-holds/{holdId}/cancel:
 *   post:
 *     summary: Cancel a waiting admin change (admin only)
 *     tags:
 *       - Users
 *     parameters:
 *       - in: path
 *         name: holdId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Cancelled.
 *       403:
 *         description: Not authorized.
 *       404:
 *         description: No such change.
 *       409:
 *         description: Already applied or cancelled.
 */
router.post(
  "/admin-holds/:holdId/cancel",
  authenticateJWT,
  async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await requireCurrentAdmin(userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const outcome = await cancelHold(String(req.params.holdId), userId, req);
      if (outcome === "not_found") {
        return res.status(404).json({ error: "Change not found" });
      }
      if (outcome === "not_pending") {
        return res.status(409).json({ error: "This change is not waiting" });
      }
      res.json({ cancelled: true });
    } catch (err) {
      authLogger.error("Failed to cancel an admin change", err);
      res.status(500).json({ error: "Failed to cancel the change" });
    }
  },
);

/**
 * @openapi
 * /users/admin-holds/{holdId}/approve:
 *   post:
 *     summary: Approve a waiting admin change (admin only)
 *     description: Applies the change right away instead of after the wait. The admin who asked for it can't approve it.
 *     tags:
 *       - Users
 *     parameters:
 *       - in: path
 *         name: holdId
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Applied.
 *       403:
 *         description: Not authorized, or this is your own change.
 *       404:
 *         description: No such change.
 *       409:
 *         description: Already applied or cancelled, or it could not be applied.
 */
router.post(
  "/admin-holds/:holdId/approve",
  authenticateJWT,
  async (req, res) => {
    const userId = (req as AuthenticatedRequest).userId;
    try {
      if (!(await requireCurrentAdmin(userId))) {
        return res.status(403).json({ error: "Not authorized" });
      }
      const outcome = await approveHold(String(req.params.holdId), userId, req);
      switch (outcome) {
        case "applied":
          return res.json({ applied: true });
        case "own":
          return res
            .status(403)
            .json({ error: "Another admin has to approve this change" });
        case "not_found":
          return res.status(404).json({ error: "Change not found" });
        case "not_pending":
          return res.status(409).json({ error: "This change is not waiting" });
        default:
          return res
            .status(409)
            .json({ error: "The change could not be applied" });
      }
    } catch (err) {
      authLogger.error("Failed to approve an admin change", err);
      res.status(500).json({ error: "Failed to approve the change" });
    }
  },
);

registerUserSessionRoutes(router, {
  authenticateJWT,
  authManager,
});

registerUserExternalAccountRoutes(router, {
  authenticateJWT,
  authManager,
});

registerUserSettingsRoutes(router, authenticateJWT);
registerUserSocketTicketRoutes(router, { authenticateJWT, authManager });
registerTlsRoutes(router, authenticateJWT);

registerUserApiKeyRoutes(router, requireAdmin, authenticateJWT);
registerBrandingRoutes(router);

registerAuthRoutes(router);
registerStepUpRoutes(router, authenticateJWT);
registerAuthCompatRoutes(router);

export default router;

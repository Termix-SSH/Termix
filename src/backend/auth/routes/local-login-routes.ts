import type { RequestHandler, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { authLogger } from "../../logging/logger.js";
import { isUsernameTaken } from "../../database/repositories/user-repository.js";
import { createCurrentUserRepository } from "../../database/repositories/factory.js";
import { shownIdentity } from "../../sync/shown-identity.js";
import {
  isAcceptableUsername,
  USERNAME_RULE_ERROR,
} from "../../users/username.js";
import { isNonEmptyString } from "../../utils/values.js";
import { isRegistrationAllowed } from "../../users/auth-settings.js";
import { answerIfBusy } from "../passwords.js";
import { checkNewPassword } from "../../users/password-rules.js";
import { registerLocalUser } from "../../users/register-user.js";
import { AuthManager } from "../auth-manager.js";
import {
  desktopAutoSessionRefusal,
  extractBearerOrCookieToken,
  resolveDesktopAutoSessionUser,
} from "../desktop-auto-session.js";
import {
  getTrustedProxyAuthConfig,
  getTrustedProxySourceAddress,
  isTrustedProxyAddress,
  resolveTrustedProxyRoles,
} from "../trusted-proxy-auth.js";
import { loginProxyUser } from "../trusted-proxy-login.js";
import { clearStepUp } from "../step-up.js";
import { verifyPasswordLogin } from "../builtin-login-methods.js";
import { logoutRedirectFor } from "../logout-redirect.js";
import { respondWithLogin, sendLoginError } from "../login-pipeline.js";
import { isNativeAppRequest } from "../session-issuer.js";
import { setAuthCookie, clearAuthCookie } from "../session-cookie.js";

const authManager = AuthManager.getInstance();

/** Sign up, sign in and sign out with what the server itself checks. */
export function registerLocalLoginRoutes(
  router: Router,
  authenticateJWT: RequestHandler,
) {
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
   *         description: Username or password is missing or breaks a rule.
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
      const problem = await checkNewPassword(password);
      if (problem) return res.status(400).json(problem);
      const created = await registerLocalUser(req, username, password);
      if ("error" in created) {
        return res.status(created.status).json({ error: created.error });
      }
      res.json({
        message: "User created",
        is_admin: created.isFirstUser,
        toast: { type: "success", message: `User created: ${username}` },
      });
    } catch (err) {
      // Lost a race with a concurrent sign-up for the same name.
      if (isUsernameTaken(err)) {
        return res.status(409).json({ error: "Username already exists" });
      }
      if (answerIfBusy(res, err)) return;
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
        return res
          .status(403)
          .json({ error: "Untrusted authentication proxy" });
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
      const login = await loginProxyUser(req, config, username, mappedRoles);
      if ("error" in login) {
        return res.status(login.status).json({ error: login.error });
      }
      const { token, policy, userRecord } = login;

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
      const { getSavedActiveUserId } =
        await import("../../sync/active-account.js");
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
}

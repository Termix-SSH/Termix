import type { Request, RequestHandler, Response, Router } from "express";
import type { AuthenticatedRequest } from "../../../types/index.js";
import { authLogger } from "../../logging/logger.js";
import { isExternalAccount } from "../../auth/external-account.js";
import {
  extractBearerOrCookieToken,
  isNativeTokenExportRequest,
} from "../../auth/desktop-auto-session.js";
import { shownIdentity } from "../../sync/shown-identity.js";
import {
  createCurrentUserAuthRepository,
  createCurrentUserRepository,
} from "../../database/repositories/factory.js";
import { findCurrentUser, requireCurrentAdmin } from "../current-user.js";
import { isNonEmptyString } from "../../utils/values.js";

/** Who is signed in, and the few facts the login screen needs. */
export function registerUserProfileRoutes(
  router: Router,
  {
    authenticateJWT,
    requireAdmin,
  }: { authenticateJWT: RequestHandler; requireAdmin: RequestHandler },
) {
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
}

import { getErrorMessage } from "../utils/error-message.js";
import { databaseLogger } from "../logging/logger.js";
import type { Request, Response, NextFunction } from "express";
import { sessionAccessRefusal } from "./session-access.js";
import { activityIntervalMs } from "./socket-sessions.js";
import {
  createCurrentSessionRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { clearAuthCookie } from "./session-cookie.js";
import {
  type JWTPayload,
  type AuthenticatedRequest,
  type RequestWithHeaders,
  ADMIN_TARGET_USER_HEADER,
  requestToken,
} from "./auth-request.js";
import { hideQueryToken, readQueryToken } from "./query-token.js";
import { applyAdminImpersonation } from "./admin-impersonation.js";
import { refuseAdminAddress } from "../http/allowed-addresses.js";
import { isSecureRequest } from "../http/security-headers.js";
import { handleApiKeyAuth } from "./api-key-auth.js";
import { coreTimers } from "../schedule/timers.js";
import { SessionTokens } from "./session-tokens.js";

/** Keeps an idle sign out away while the session is used. */
function noteActivity({ sessionId, idleTimeout }: JWTPayload): void {
  if (!sessionId) return;
  createCurrentSessionRepository()
    .touch(
      sessionId,
      undefined,
      activityIntervalMs({ idleTimeout: idleTimeout ?? null }),
    )
    .catch((error) => {
      databaseLogger.warn("Failed to update session lastActiveAt", {
        operation: "session_update_last_active",
        sessionId,
        error: getErrorMessage(error),
      });
    });
}

/**
 * Signs people in and guards the routes. Each layer below adds one part:
 * stored sessions, the user's data key, then tokens.
 */
class AuthManager extends SessionTokens {
  private static instance: AuthManager;

  private constructor() {
    super();
    coreTimers.every(5 * 60 * 1000, () => this.cleanupExpiredSessions(), {
      id: "session_cleanup",
    });
  }

  static getInstance(): AuthManager {
    if (!this.instance) {
      this.instance = new AuthManager();
    }
    return this.instance;
  }

  async initialize(): Promise<void> {
    await this.systemCrypto.getJWTSecret();
  }

  getSecureCookieOptions(
    req: RequestWithHeaders,
    maxAge: number = 24 * 60 * 60 * 1000,
  ) {
    return {
      httpOnly: true,
      secure: isSecureRequest(req),
      sameSite: "lax" as const,
      maxAge: maxAge,
      path: "/",
    };
  }

  getClearCookieOptions(req: RequestWithHeaders) {
    return {
      httpOnly: true,
      secure: isSecureRequest(req),
      sameSite: "lax" as const,
      path: "/",
    };
  }

  /**
   * framePluginId: the plugin whose routes this guards, so that plugin's
   * frame tokens are taken. Every other route refuses them.
   */
  createAuthMiddleware(options: { framePluginId?: string } = {}) {
    return async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as AuthenticatedRequest;
      const { token: headerOrCookieToken, refused } = requestToken(authReq);
      if (refused) {
        return res.status(403).json({ error: "Not allowed from this origin" });
      }

      const fromQuery =
        !headerOrCookieToken && options.framePluginId
          ? readQueryToken(req, options.framePluginId)
          : null;
      if (fromQuery === "refused") {
        return res.status(401).json({ error: "Invalid token" });
      }

      const token = fromQuery?.token ?? headerOrCookieToken;
      if (!token) {
        return res.status(401).json({ error: "Missing authentication token" });
      }

      if (token.startsWith("tmx_")) {
        if (fromQuery) {
          return res.status(401).json({ error: "Invalid token" });
        }
        return handleApiKeyAuth(authReq, res, next, token);
      }

      const payload = await this.readSession(res, token, options);
      if (payload === undefined) return;

      if (fromQuery) {
        if (payload?.purpose !== "plugin-frame") {
          return res.status(401).json({ error: "Invalid token" });
        }
        hideQueryToken(req, res, fromQuery);
      }
      if (!payload) {
        return clearAuthCookie(req, res, "jwt", this.getClearCookieOptions(req))
          .status(401)
          .json({ error: "Invalid token" });
      }

      if (this.refuseSession(req, res, payload)) return;
      if (await refuseAdminAddress(req, res, payload.userId)) return;

      noteActivity(payload);

      authReq.userId = payload.userId;
      authReq.sessionId = payload.sessionId;
      authReq.pendingTOTP = payload.pendingTOTP;
      authReq.sessionRestriction = payload.restriction ?? null;
      authReq.frameToken = payload.purpose === "plugin-frame";

      if (authReq.headers[ADMIN_TARGET_USER_HEADER]) {
        // A frame acts only as the user who opened it.
        if (authReq.frameToken) {
          return res.status(403).json({ error: "Not allowed" });
        }
        const handled = await applyAdminImpersonation(
          authReq,
          res,
          payload.userId,
        );
        if (handled) return;
      }

      next();
    };
  }

  /** Undefined when the session could not be read and the answer was sent. */
  private async readSession(
    res: Response,
    token: string,
    options: { framePluginId?: string } = {},
  ): Promise<JWTPayload | null | undefined> {
    try {
      return await this.checkToken(token, options);
    } catch (error) {
      databaseLogger.error("Session check failed in middleware", error, {
        operation: "middleware_session_check_failed",
      });
      res.status(500).json({ error: "Session check failed" });
      return undefined;
    }
  }

  /** Sends the refusal and returns true when this session may not use the route. */
  private refuseSession(
    req: Request,
    res: Response,
    payload: JWTPayload,
  ): boolean {
    const path = (req.originalUrl || req.url || "").split("?")[0];
    const refusal = sessionAccessRefusal(payload, path, req.method);
    if (!refusal) return false;
    res
      .status(refusal.status)
      .json({ error: refusal.error, code: refusal.code });
    return true;
  }

  createDataAccessMiddleware() {
    return async (req: Request, res: Response, next: NextFunction) => {
      const authReq = req as AuthenticatedRequest;
      const userId = authReq.userId;
      if (!userId) {
        return res.status(401).json({ error: "Authentication required" });
      }

      authReq.dataKey = this.userKeys.tryGetUserDEK(userId) ?? undefined;
      next();
    };
  }

  createAdminMiddleware() {
    return async (req: Request, res: Response, next: NextFunction) => {
      const { token, refused } = requestToken(req);
      if (refused) {
        return res.status(403).json({ error: "Not allowed from this origin" });
      }

      if (!token) {
        return res.status(401).json({ error: "Missing authentication token" });
      }

      if (token.startsWith("tmx_")) {
        return handleApiKeyAuth(
          req as AuthenticatedRequest,
          res,
          next,
          token,
          true,
        );
      }

      const payload = await this.readSession(res, token);
      if (payload === undefined) return;

      if (!payload) {
        return clearAuthCookie(req, res, "jwt", this.getClearCookieOptions(req))
          .status(401)
          .json({ error: "Invalid token" });
      }

      if (this.refuseSession(req, res, payload)) return;

      try {
        const user = await createCurrentUserRepository().findById(
          payload.userId,
        );

        if (!user?.isAdmin || user.disabledAt) {
          databaseLogger.warn(
            "Non-admin user attempted to access admin endpoint",
            {
              operation: "admin_access_denied",
              userId: payload.userId,
              endpoint: req.path,
            },
          );
          return res.status(403).json({ error: "Admin access required" });
        }

        if (await refuseAdminAddress(req, res, payload.userId)) return;

        const authReq = req as AuthenticatedRequest;
        authReq.userId = payload.userId;
        authReq.sessionId = payload.sessionId;
        authReq.pendingTOTP = payload.pendingTOTP;
        next();
      } catch (error) {
        databaseLogger.error("Failed to verify admin privileges", error, {
          operation: "admin_check_failed",
          userId: payload.userId,
        });
        return res
          .status(500)
          .json({ error: "Failed to verify admin privileges" });
      }
    };
  }
}

export { AuthManager };

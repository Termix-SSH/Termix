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
  consumeDownloadTicket,
  DOWNLOAD_TICKET_QUERY_PARAM,
} from "../plugins/download-tickets.js";
import {
  type JWTPayload,
  type AuthenticatedRequest,
  type RequestWithHeaders,
  ADMIN_TARGET_USER_HEADER,
  FRAME_TOKEN_QUERY_PARAM,
  readQueryParam,
  stripQueryParam,
  requestToken,
} from "./auth-request.js";
import { applyAdminImpersonation } from "./admin-impersonation.js";
import { refuseAdminAddress } from "../http/allowed-addresses.js";
import { handleApiKeyAuth } from "./api-key-auth.js";
import { coreTimers } from "../schedule/timers.js";
import { SessionTokens } from "./session-tokens.js";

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
    await this.systemCrypto.initializeJWTSecret();
  }

  getSecureCookieOptions(
    req: RequestWithHeaders,
    maxAge: number = 24 * 60 * 60 * 1000,
  ) {
    return {
      httpOnly: true,
      secure: req.secure || req.headers["x-forwarded-proto"] === "https",
      sameSite: "lax" as const,
      maxAge: maxAge,
      path: "/",
    };
  }

  getClearCookieOptions(req: RequestWithHeaders) {
    return {
      httpOnly: true,
      secure: req.secure || req.headers["x-forwarded-proto"] === "https",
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

      let token = headerOrCookieToken;
      let fromQueryFrameToken = false;
      let downloadTicket = false;
      if (
        !token &&
        options.framePluginId &&
        (req.method === "GET" || req.method === "HEAD")
      ) {
        const queryToken = readQueryParam(req, FRAME_TOKEN_QUERY_PARAM);
        const ticket = queryToken
          ? undefined
          : readQueryParam(req, DOWNLOAD_TICKET_QUERY_PARAM);
        if (queryToken) {
          token = queryToken;
          fromQueryFrameToken = true;
        } else if (ticket) {
          // The shell's one use download link: it holds a frame token for
          // this plugin and this exact path.
          const held = consumeDownloadTicket(
            ticket,
            options.framePluginId,
            req.url,
          );
          if (!held) {
            return res.status(401).json({ error: "Invalid token" });
          }
          token = held;
          fromQueryFrameToken = true;
          downloadTicket = true;
        }
      }

      if (!token) {
        return res.status(401).json({ error: "Missing authentication token" });
      }

      if (token.startsWith("tmx_")) {
        if (fromQueryFrameToken) {
          return res.status(401).json({ error: "Invalid token" });
        }
        return handleApiKeyAuth(authReq, res, next, token);
      }

      const payload = await this.verifyJWTToken(token, {
        framePluginId: options.framePluginId,
      });

      if (
        !payload ||
        (fromQueryFrameToken && payload.purpose !== "plugin-frame")
      ) {
        if (fromQueryFrameToken) {
          return res.status(401).json({ error: "Invalid token" });
        }
        return clearAuthCookie(req, res, "jwt", this.getClearCookieOptions(req))
          .status(401)
          .json({ error: "Invalid token" });
      }

      if (fromQueryFrameToken) {
        const param = downloadTicket
          ? DOWNLOAD_TICKET_QUERY_PARAM
          : FRAME_TOKEN_QUERY_PARAM;
        if (typeof req.url === "string") {
          req.url = stripQueryParam(req.url, param);
        }
        if (typeof req.originalUrl === "string") {
          req.originalUrl = stripQueryParam(req.originalUrl, param);
        }
        // Express 4 / mock requests keep req.query as a plain object; Express 5
        // computes it from req.url via a getter.
        const queryDesc = Object.getOwnPropertyDescriptor(req, "query");
        if (queryDesc && "value" in queryDesc && req.query) {
          delete (req.query as Record<string, unknown>)[param];
        }
        res.setHeader("Referrer-Policy", "no-referrer");
        if (downloadTicket) {
          // Opened by the shell, not a frame: always a file, never a page.
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Content-Disposition", "attachment");
          res.setHeader("X-Content-Type-Options", "nosniff");
          res.setHeader(
            "Content-Security-Policy",
            "default-src 'none'; sandbox",
          );
        }
      }

      if (this.refuseSession(req, res, payload)) return;
      if (await refuseAdminAddress(req, res, payload.userId)) return;

      if (payload.sessionId) {
        try {
          const sessionRepository = createCurrentSessionRepository();
          const session = await sessionRepository.findById(payload.sessionId);

          if (!session) {
            databaseLogger.warn("Session not found in middleware", {
              operation: "middleware_session_not_found",
              sessionId: payload.sessionId,
              userId: payload.userId,
            });
            return clearAuthCookie(
              req,
              res,
              "jwt",
              this.getClearCookieOptions(req),
            )
              .status(401)
              .json({
                error: "Session not found",
                code: "SESSION_NOT_FOUND",
              });
          }

          const sessionExpiryTime = new Date(session.expiresAt).getTime();
          const currentTime = Date.now();
          const isExpired = sessionExpiryTime < currentTime;

          if (isExpired) {
            databaseLogger.warn("Session has expired", {
              operation: "session_expired",
              sessionId: payload.sessionId,
              expiresAt: session.expiresAt,
              expiryTime: sessionExpiryTime,
              currentTime: currentTime,
              difference: currentTime - sessionExpiryTime,
            });

            sessionRepository.revoke(payload.sessionId).catch((error) => {
              databaseLogger.error("Failed to delete expired session", error, {
                operation: "expired_session_delete_failed",
                sessionId: payload.sessionId,
              });
            });

            return clearAuthCookie(
              req,
              res,
              "jwt",
              this.getClearCookieOptions(req),
            )
              .status(401)
              .json({
                error: "Session has expired",
                code: "SESSION_EXPIRED",
              });
          }

          sessionRepository
            .touch(payload.sessionId, undefined, activityIntervalMs(session))
            .then(() => {})
            .catch((error) => {
              databaseLogger.warn("Failed to update session lastActiveAt", {
                operation: "session_update_last_active",
                sessionId: payload.sessionId,
                error: getErrorMessage(error),
              });
            });
        } catch (error) {
          databaseLogger.error("Session check failed in middleware", error, {
            operation: "middleware_session_check_failed",
            sessionId: payload.sessionId,
          });
          return res.status(500).json({ error: "Session check failed" });
        }
      }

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

      const payload = await this.verifyJWTToken(token);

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

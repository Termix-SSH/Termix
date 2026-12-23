/** Issues, checks and refreshes the tokens a sign in hands out. */
import { getErrorMessage } from "../utils/error-message.js";
import { readToken, signToken, verifyToken } from "./jwt.js";
import { databaseLogger } from "../logging/logger.js";
import { nanoid } from "nanoid";
import type { ExternalSessionRef } from "./types.js";
import { idleExpired } from "./socket-sessions.js";
import type { DeviceType } from "./user-agent-parser.js";
import {
  createCurrentSettingsRepository,
  createCurrentSessionRepository,
  createCurrentUserRepository,
} from "../database/repositories/factory.js";
import { type JWTPayload } from "./auth-request.js";
import { UserUnlock } from "./user-unlock.js";

/** How long a plugin frame token lives. Frames ask for a new one before. */
const PLUGIN_FRAME_TOKEN_SECONDS = 300;

/** sessions.device_type of a session a plugin minted with ctx.auth.issueUserToken. */
const PLUGIN_SESSION_DEVICE_TYPE = "plugin";

function serializeExternalSession(
  ref: ExternalSessionRef | null | undefined,
): string | null {
  if (!ref || (!ref.sub && !ref.sid)) return null;
  return JSON.stringify({
    providerId: ref.providerId ?? null,
    sub: ref.sub ?? null,
    sid: ref.sid ?? null,
    ...(ref.methodId ? { methodId: ref.methodId } : {}),
  });
}

/** Thrown when something tries to sign in an account that is turned off. */
class AccountDisabledError extends Error {
  readonly code = "ACCOUNT_DISABLED";
  constructor() {
    super("This account is turned off");
  }
}

export class SessionTokens extends UserUnlock {
  async generateJWTToken(
    userId: string,
    options: {
      expiresIn?: string;
      pendingTOTP?: boolean;
      rememberMe?: boolean;
      deviceType?: DeviceType;
      deviceInfo?: string;
      externalSession?: ExternalSessionRef | null;
      /** Caps the lifetime, from the login policy. */
      maxAgeSeconds?: number | null;
      /** Stored on the session, see SECOND_FACTOR_SETUP. */
      restriction?: string | null;
      idleTimeoutSeconds?: number | null;
    } = {},
  ): Promise<string> {
    // Last line of defense: no login path may issue a token for an account
    // that is turned off.
    const owner = await createCurrentUserRepository().findById(userId);
    if (owner?.disabledAt) {
      throw new AccountDisabledError();
    }
    const jwtSecret = await this.systemCrypto.getJWTSecret();

    const timeoutValue = await createCurrentSettingsRepository().get(
      "session_timeout_hours",
    );
    const defaultExpiry = `${timeoutValue ? parseInt(timeoutValue, 10) || 24 : 24}h`;

    let expiresIn = options.expiresIn;
    if (!expiresIn && !options.pendingTOTP) {
      if (options.rememberMe) {
        expiresIn = "30d";
      } else {
        expiresIn = defaultExpiry;
      }
    } else if (!expiresIn) {
      expiresIn = defaultExpiry;
    }
    if (
      options.maxAgeSeconds &&
      options.maxAgeSeconds * 1000 < this.parseExpiresIn(expiresIn)
    ) {
      expiresIn = `${Math.floor(options.maxAgeSeconds)}s`;
    }

    const expirationMs = this.parseExpiresIn(expiresIn);
    const expiresInSeconds = expirationMs / 1000;

    const payload: JWTPayload = { userId };
    if (options.pendingTOTP) {
      return signToken({ ...payload, pendingTOTP: true }, jwtSecret, {
        expiresInSeconds,
        id: nanoid(),
      });
    }

    if (options.deviceType && options.deviceInfo) {
      const sessionId = nanoid();
      payload.sessionId = sessionId;

      const token = await signToken(payload, jwtSecret, { expiresInSeconds });

      const now = new Date();
      const expiresAt = new Date(now.getTime() + expirationMs).toISOString();
      const createdAt = now.toISOString();

      try {
        await createCurrentSessionRepository().create({
          id: sessionId,
          userId,
          jwtToken: token,
          deviceType: options.deviceType,
          deviceInfo: options.deviceInfo,
          externalSessionRef: serializeExternalSession(options.externalSession),
          createdAt,
          expiresAt,
          lastActiveAt: createdAt,
          restriction: options.restriction ?? null,
          idleTimeout: options.idleTimeoutSeconds ?? null,
        });
      } catch (error) {
        databaseLogger.error("Failed to create session", error, {
          operation: "session_create_failed",
          userId,
          sessionId,
        });
        // A token without its session row would carry none of its limits.
        throw error;
      }

      return token;
    }

    return signToken(payload, jwtSecret, { expiresInSeconds });
  }

  protected parseExpiresIn(expiresIn: string): number {
    const match = expiresIn.match(/^(\d+)([smhd])$/);
    if (!match) return 24 * 60 * 60 * 1000;

    const value = parseInt(match[1]);
    const unit = match[2];

    switch (unit) {
      case "s":
        return value * 1000;
      case "m":
        return value * 60 * 1000;
      case "h":
        return value * 60 * 60 * 1000;
      case "d":
        return value * 24 * 60 * 60 * 1000;
      default:
        return 24 * 60 * 60 * 1000;
    }
  }

  /**
   * A one minute token for opening a WebSocket. A browser cannot read its
   * HttpOnly cookie, and a proxy that rewrites Host makes the cookie look
   * like it came from another site, so the page asks for one of these.
   */
  async issueSocketTicket(
    userId: string,
    sessionId: string,
    apiKeyId?: string,
  ): Promise<string> {
    const payload: JWTPayload = { userId, sessionId, purpose: "ws" };
    if (apiKeyId) payload.apiKeyId = apiKeyId;
    return signToken(payload, await this.systemCrypto.getJWTSecret(), {
      expiresInSeconds: 60,
    });
  }

  /**
   * A short token for one plugin's sandboxed frames. It opens that plugin's
   * own routes and sockets and nothing else, and dies with the session.
   */
  async issuePluginFrameToken(
    userId: string,
    sessionId: string,
    pluginId: string,
  ): Promise<{ token: string; expiresIn: number }> {
    const payload: JWTPayload = {
      userId,
      sessionId,
      purpose: "plugin-frame",
      pluginId,
    };
    const token = await signToken(
      payload,
      await this.systemCrypto.getJWTSecret(),
      { expiresInSeconds: PLUGIN_FRAME_TOKEN_SECONDS },
    );
    return { token, expiresIn: PLUGIN_FRAME_TOKEN_SECONDS };
  }

  /**
   * A one minute socket ticket for an API key. The key has no login session,
   * so a two minute session a plugin could have minted carries the ticket. It
   * can open plugin sockets and call nothing else.
   */
  async issueApiKeySocketTicket(
    userId: string,
    keyId: string,
  ): Promise<string> {
    const { token } = await this.issuePluginSession(userId, {
      pluginId: "api-key",
      purpose: `socket ${keyId.slice(0, 8)}`,
      ttlSeconds: 120,
    });
    const sessionId = readToken<JWTPayload>(token).sessionId!;
    return this.issueSocketTicket(userId, sessionId, keyId);
  }

  /**
   * A session a plugin mints for a user, to call core's API as them. It is
   * an ordinary session row, so it verifies, expires and shows up like a
   * login, marked with the plugin and why.
   */
  async issuePluginSession(
    userId: string,
    options: { pluginId: string; purpose: string; ttlSeconds: number },
  ): Promise<{ token: string; expiresAt: string }> {
    const sessionId = nanoid();
    const token = await signToken(
      { userId, sessionId } satisfies JWTPayload,
      await this.systemCrypto.getJWTSecret(),
      { expiresInSeconds: options.ttlSeconds },
    );
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + options.ttlSeconds * 1000,
    ).toISOString();
    await createCurrentSessionRepository().create({
      id: sessionId,
      userId,
      jwtToken: token,
      deviceType: PLUGIN_SESSION_DEVICE_TYPE,
      deviceInfo: `${options.pluginId}: ${options.purpose}`,
      createdAt: now.toISOString(),
      expiresAt,
      lastActiveAt: now.toISOString(),
    });
    return { token, expiresAt };
  }

  async verifyJWTToken(
    token: string,
    options: { allowSocketTicket?: boolean; framePluginId?: string } = {},
  ): Promise<JWTPayload | null> {
    try {
      const jwtSecret = await this.systemCrypto.getJWTSecret();

      const payload = await verifyToken<JWTPayload>(token, jwtSecret);
      if (
        payload.purpose !== undefined &&
        !(payload.purpose === "ws" && options.allowSocketTicket) &&
        !(
          payload.purpose === "plugin-frame" &&
          !!options.framePluginId &&
          payload.pluginId === options.framePluginId
        )
      ) {
        return null;
      }
      if (payload.purpose === "plugin-frame" && !payload.sessionId) {
        return null;
      }

      if (payload.sessionId) {
        try {
          const sessionRecord = await createCurrentSessionRepository().findById(
            payload.sessionId,
          );

          if (!sessionRecord) {
            databaseLogger.warn("Session not found during JWT verification", {
              operation: "jwt_verify_session_not_found",
              sessionId: payload.sessionId,
              userId: payload.userId,
            });
            return null;
          }

          if (new Date(sessionRecord.expiresAt).getTime() < Date.now()) {
            return null;
          }
          payload.pluginSession =
            sessionRecord.deviceType === PLUGIN_SESSION_DEVICE_TYPE;
          payload.restriction = sessionRecord.restriction ?? null;

          if (this.idleExpired(sessionRecord)) {
            databaseLogger.info("Session ended after idle timeout", {
              operation: "session_idle_timeout",
              sessionId: payload.sessionId,
              userId: payload.userId,
            });
            await createCurrentSessionRepository()
              .revoke(payload.sessionId)
              .catch(() => {});
            return null;
          }

          await this.migrateDataKeyFromPayload(payload);
        } catch (dbError) {
          databaseLogger.error(
            "Failed to check session in database during JWT verification",
            dbError,
            {
              operation: "jwt_verify_session_check_failed",
              sessionId: payload.sessionId,
            },
          );
          return null;
        }
      } else if (payload.pendingTOTP) {
        await this.migrateDataKeyFromPayload(payload);
      } else {
        // Every real login has a session row to revoke; a signed token
        // without one did not come from this server's login.
        return null;
      }
      return payload;
    } catch (error) {
      databaseLogger.warn("JWT verification failed", {
        operation: "jwt_verify_failed",
        error: getErrorMessage(error),
        errorName: error instanceof Error ? error.name : "Unknown",
      });
      return null;
    }
  }

  protected idleExpired(session: {
    idleTimeout: number | null;
    lastActiveAt: string;
  }): boolean {
    return idleExpired(session);
  }

  async refreshSessionToken(
    userId: string,
    sessionId: string,
  ): Promise<{ token: string; maxAge: number } | null> {
    const sessionRecord =
      await createCurrentSessionRepository().findById(sessionId);

    if (!sessionRecord || sessionRecord.userId !== userId) {
      return null;
    }

    const expiresAt = new Date(sessionRecord.expiresAt).getTime();
    const maxAge = expiresAt - Date.now();
    if (!Number.isFinite(maxAge) || maxAge <= 0) {
      return null;
    }

    const payload: JWTPayload = { userId, sessionId };

    const token = await signToken(
      payload,
      await this.systemCrypto.getJWTSecret(),
      { expiresInSeconds: Math.ceil(maxAge / 1000) },
    );

    await createCurrentSessionRepository().updateToken(sessionId, token);

    return { token, maxAge };
  }

  invalidateJWTToken(_token: string): void {
    // expected - no-op, JWT tokens are stateless
  }

  invalidateUserTokens(_userId: string): void {
    // expected - no-op, handled by session management
  }
}

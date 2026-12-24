/** The stored sessions and trusted devices of a user: list, end, clean up. */
import { databaseLogger, authLogger } from "../logging/logger.js";
import { nanoid } from "nanoid";
import { inArray, isNotNull } from "drizzle-orm";
import type { ExternalSessionRef } from "./types.js";
import { endSocketSession } from "./socket-sessions.js";
import { sessionsEnded } from "./session-ended.js";
import { getDb } from "../database/db/index.js";
import { sessions } from "../database/db/schema.js";
import {
  createCurrentSessionRepository,
  createCurrentTrustedDeviceRepository,
} from "../database/repositories/factory.js";

function parseExternalSession(
  value: string | null | undefined,
): ExternalSessionRef | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as ExternalSessionRef;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export class SessionRecords {
  async revokeSession(sessionId: string): Promise<boolean> {
    try {
      authLogger.info("User session invalidated", {
        operation: "user_logout",
        sessionId,
      });

      await createCurrentSessionRepository().revoke(sessionId);

      return true;
    } catch (error) {
      databaseLogger.error("Failed to delete session", error, {
        operation: "session_delete_failed",
        sessionId,
      });
      return false;
    }
  }

  async revokeAllUserSessions(
    userId: string,
    exceptSessionId?: string,
  ): Promise<number> {
    try {
      const sessionRepository = createCurrentSessionRepository();
      const userSessions = await sessionRepository.listByUserId(userId);

      const deletedCount = userSessions.filter(
        (s) => !exceptSessionId || s.id !== exceptSessionId,
      ).length;

      authLogger.info("All user sessions invalidated", {
        operation: "user_logout_all",
        userId,
        sessionCount: deletedCount,
      });

      await sessionRepository.revokeAllForUser(userId, exceptSessionId);

      return deletedCount;
    } catch (error) {
      databaseLogger.error("Failed to delete user sessions", error, {
        operation: "user_sessions_delete_failed",
        userId,
      });
      return 0;
    }
  }

  async revokeSessionsByExternalSession(params: {
    providerId?: number | null;
    sub?: string | null;
    sid?: string | null;
  }): Promise<number> {
    const { providerId, sub, sid } = params;
    if (!sub && !sid) return 0;

    try {
      const db = getDb();
      const candidates = await db
        .select({
          id: sessions.id,
          userId: sessions.userId,
          ref: sessions.externalSessionRef,
        })
        .from(sessions)
        .where(isNotNull(sessions.externalSessionRef));

      const matched = candidates.filter((row) => {
        const ref = parseExternalSession(row.ref);
        if (!ref) return false;
        if (sid ? ref.sid !== sid : ref.sub !== sub) return false;
        return providerId == null || ref.providerId === providerId;
      });
      const matchedIds = matched.map((row) => row.id);

      if (matchedIds.length === 0) return 0;

      await db.delete(sessions).where(inArray(sessions.id, matchedIds));
      for (const { id, userId } of matched) {
        endSocketSession(id);
        sessionsEnded({ userId, sessionId: id });
      }

      authLogger.info("Sessions revoked via back-channel logout", {
        operation: "external_backchannel_logout",
        providerId,
        sessionCount: matchedIds.length,
      });

      const { DatabaseSaveTrigger } = await import("../database/db/index.js");
      await DatabaseSaveTrigger.forceSave("external_session_revoked");

      return matchedIds.length;
    } catch (error) {
      databaseLogger.error(
        "Failed to revoke sessions via back-channel logout",
        error,
        {
          operation: "external_backchannel_logout_failed",
        },
      );
      throw error;
    }
  }

  async cleanupExpiredSessions(): Promise<number> {
    try {
      const sessionRepository = createCurrentSessionRepository();
      const now = new Date();
      await sessionRepository.hashStoredTokens();
      const expiredSessions = await sessionRepository.listExpired(now);

      const expiredCount = expiredSessions.length;

      if (expiredCount === 0) {
        return 0;
      }

      await sessionRepository.deleteExpired(now);

      return expiredCount;
    } catch (error) {
      databaseLogger.error("Failed to cleanup expired sessions", error, {
        operation: "sessions_cleanup_failed",
      });
      return 0;
    }
  }

  async getAllSessions(): Promise<Record<string, unknown>[]> {
    try {
      return createCurrentSessionRepository().listAll();
    } catch (error) {
      databaseLogger.error("Failed to get all sessions", error, {
        operation: "sessions_get_all_failed",
      });
      return [];
    }
  }

  async getUserSessions(userId: string): Promise<Record<string, unknown>[]> {
    try {
      return createCurrentSessionRepository().listByUserId(userId);
    } catch (error) {
      databaseLogger.error("Failed to get user sessions", error, {
        operation: "sessions_get_user_failed",
        userId,
      });
      return [];
    }
  }

  async logoutUser(userId: string, sessionId?: string): Promise<void> {
    const sessionRepository = createCurrentSessionRepository();

    try {
      if (sessionId) {
        await sessionRepository.revoke(sessionId);
      } else {
        await sessionRepository.revokeAllForUser(userId);
      }
    } catch (error) {
      databaseLogger.error("Failed to revoke sessions on logout", error, {
        operation: "session_delete_logout_failed",
        userId,
        sessionId,
      });
    }
  }

  async isTrustedDevice(
    userId: string,
    deviceFingerprint: string,
  ): Promise<boolean> {
    try {
      const trustedDeviceRepository = createCurrentTrustedDeviceRepository();
      const device = await trustedDeviceRepository.findByUserAndFingerprint(
        userId,
        deviceFingerprint,
      );

      if (!device) {
        return false;
      }

      const now = new Date();
      const expiresAt = new Date(device.expiresAt);

      if (now > expiresAt) {
        await this.removeTrustedDevice(userId, deviceFingerprint);
        return false;
      }

      await trustedDeviceRepository.touch(
        userId,
        deviceFingerprint,
        now.toISOString(),
      );

      return true;
    } catch (error) {
      authLogger.error("Failed to check trusted device", { userId, error });
      return false;
    }
  }

  async addTrustedDevice(
    userId: string,
    deviceFingerprint: string,
    deviceType: string,
    deviceInfo: string,
  ): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

    await createCurrentTrustedDeviceRepository().upsert({
      id: nanoid(),
      userId,
      deviceFingerprint,
      deviceType,
      deviceInfo,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      lastUsedAt: now.toISOString(),
    });
  }

  async removeTrustedDevice(
    userId: string,
    deviceFingerprint: string,
  ): Promise<void> {
    await createCurrentTrustedDeviceRepository().deleteByUserAndFingerprint(
      userId,
      deviceFingerprint,
    );
  }
}

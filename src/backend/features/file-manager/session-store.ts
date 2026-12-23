import { getErrorMessage } from "../../utils/error-message.js";
import { createLogger } from "../shared/logger.js";
import type { PendingTOTPSession, SSHSession } from "./session.js";
import { runDetached } from "./detached.js";
import type { FeatureContext } from "../types.js";
import { endQuietly } from "../../utils/end-quietly.js";
import { countSessions } from "../../metrics/registry.js";

export type SessionStore = ReturnType<typeof createSessionStore>;

/** The open SSH sessions of the file manager and the logins that wait for a code. */
export function createSessionStore(ctx: FeatureContext) {
  const fileLogger = createLogger(ctx.log);
  // No prototype, so an id like "__proto__" is only ever a missing key.
  const sshSessions: Record<string, SSHSession> = Object.create(null);
  const pendingTOTPSessions: Record<string, PendingTOTPSession> =
    Object.create(null);
  countSessions("file_manager", () => Object.keys(sshSessions).length);

  function cleanupSession(sessionId: string) {
    const session = sshSessions[sessionId];
    if (!session) return;
    if (session.activeOperations > 0) {
      fileLogger.warn(
        `Deferring session cleanup for ${sessionId} - ${session.activeOperations} active operations`,
        {
          operation: "cleanup_deferred",
          sessionId,
          activeOperations: session.activeOperations,
        },
      );
      scheduleSessionCleanup(sessionId);
      return;
    }
    try {
      if (session.sftp) {
        session.sftp.end();
        session.sftp = undefined;
      }
    } catch {
      // expected
    }
    endQuietly(session.client);
    clearTimeout(session.timeout);
    delete sshSessions[sessionId];
  }

  function scheduleSessionCleanup(sessionId: string) {
    const session = sshSessions[sessionId];
    if (!session) return;
    if (session.timeout) clearTimeout(session.timeout);
    session.timeout = setTimeout(
      () => cleanupSession(sessionId),
      30 * 60 * 1000,
    );
  }

  // Pending TOTP and browser sign-in parking sessions expire on their own; sweep stale
  // ones so a session left mid-handshake doesn't leak an open ssh2 Client.
  const pendingSweep = setInterval(() => {
    const now = Date.now();
    for (const sessionId of Object.keys(pendingTOTPSessions)) {
      const session = pendingTOTPSessions[sessionId];
      if (now - session.createdAt > 300000) {
        endQuietly(session.client);
        delete pendingTOTPSessions[sessionId];
      }
    }
  }, 60000);
  ctx.disposables.add(() => clearInterval(pendingSweep));
  ctx.disposables.add(() => {
    for (const sessionId of Object.keys(sshSessions)) cleanupSession(sessionId);
  });

  function verifySessionOwnership(
    session: SSHSession,
    userId: string,
  ): boolean {
    return !session.userId || session.userId === userId;
  }

  async function logFileManagerActivity(
    hostId: number,
    userId: string,
    username: string,
    ip: string,
    port: number,
  ): Promise<void> {
    try {
      // Runs after the connection is set up, maybe after the request's token
      // is gone, so it runs detached and names the user itself.
      await runDetached(() =>
        ctx.asUser(userId, async () => {
          const host = await ctx.hosts.get(hostId);
          await ctx.hosts.recordActivity(
            hostId,
            "file_manager",
            host?.name || `${username}@${ip}:${port}`,
          );
        }),
      );
    } catch (error) {
      fileLogger.warn("Failed to log file manager activity", {
        operation: "activity_log_error",
        userId,
        hostId,
        error: getErrorMessage(error),
      });
    }
  }

  return {
    sshSessions,
    pendingTOTPSessions,
    cleanupSession,
    scheduleSessionCleanup,
    verifySessionOwnership,
    logFileManagerActivity,
  };
}

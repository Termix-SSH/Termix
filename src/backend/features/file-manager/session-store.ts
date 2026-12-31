import { getErrorMessage } from "../../utils/error-message.js";
import { createLogger } from "../shared/logger.js";
import type { Request } from "express";
import { cleanLeftovers } from "./leftovers.js";
import { OwnedSessions } from "./owned-sessions.js";
import {
  ChannelOpenSerializer,
  getSessionSftp,
  type PendingTOTPSession,
  type SSHSession,
} from "./session.js";
import { runWithoutActor } from "../../plugins/actor.js";
import type { FeatureContext } from "../types.js";
import { endQuietly } from "../../utils/end-quietly.js";
import { countSessions } from "../../metrics/registry.js";

export type SessionStore = ReturnType<typeof createSessionStore>;

type SessionLogin = Pick<
  SSHSession,
  | "client"
  | "ip"
  | "port"
  | "hostId"
  | "username"
  | "sudoPassword"
  | "scpLegacy"
> & { userId: string };

const IDLE_MS = 30 * 60_000;
const CLOSE_RETRY_MS = 60_000;

/** The open SSH sessions of the file manager and the logins that wait for a code. */
export function createSessionStore(ctx: FeatureContext) {
  const fileLogger = createLogger(ctx.log);
  const sshSessions = new OwnedSessions<SSHSession>();
  const pendingTOTPSessions = new OwnedSessions<PendingTOTPSession>();
  countSessions("file_manager", () => sshSessions.size);

  /** Ends a session, once whatever still runs on it is done. */
  function closeSession(session: SSHSession) {
    clearTimeout(session.timeout);
    if (session.activeOperations > 0) {
      session.timeout = setTimeout(() => closeSession(session), CLOSE_RETRY_MS);
      return;
    }
    try {
      session.sftp?.end();
    } catch {
      // Already gone.
    }
    session.sftp = undefined;
    endQuietly(session.client);
    sshSessions.drop(session);
  }

  /** Starts the idle time again. */
  function keepSession(session: SSHSession) {
    clearTimeout(session.timeout);
    session.timeout = setTimeout(() => closeSession(session), IDLE_MS);
  }

  // Pending TOTP and browser sign-in parking sessions expire on their own; sweep stale
  // ones so a session left mid-handshake doesn't leak an open ssh2 Client.
  const pendingSweep = setInterval(() => {
    const now = Date.now();
    for (const session of pendingTOTPSessions.all()) {
      if (now - session.createdAt > 300000) {
        endQuietly(session.client);
        pendingTOTPSessions.drop(session);
      }
    }
  }, 60000);
  ctx.disposables.add(() => clearInterval(pendingSweep));
  ctx.disposables.add(() => {
    for (const session of sshSessions.all()) {
      session.activeOperations = 0;
      closeSession(session);
    }
  });

  async function recordActivity(login: SessionLogin): Promise<void> {
    const { hostId, userId, username, ip, port } = login;
    if (!hostId) return;
    try {
      // Not part of the request any more, so it names the user itself.
      await runWithoutActor(() =>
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

  /** Takes a connection that just logged in as the session with this id. */
  function addSession(
    req: Request,
    sessionId: string,
    login: SessionLogin,
  ): void {
    const session = {
      ...login,
      isConnected: true,
      lastActive: Date.now(),
      activeOperations: 0,
      channelOpener: new ChannelOpenSerializer(),
    };
    // A new login under the same id must not leave the old one open.
    const old = sshSessions.get(login.userId, sessionId);
    if (old) closeSession(old);
    sshSessions.set(sessionId, session);
    keepSession(session);
    // Open SFTP now so the first listing does not pay for it; fallbacks stay lazy.
    void getSessionSftp(session)
      .catch(() => {})
      .then(() => cleanLeftovers(session));
    void ctx.audit.record({
      request: req,
      action: "file_manager_connect",
      resourceType: "host",
      resourceId: login.hostId ? String(login.hostId) : undefined,
      resourceName: `${login.username}@${login.ip}:${login.port}`,
      success: true,
    });
    void recordActivity(login);
  }

  return {
    sshSessions,
    pendingTOTPSessions,
    closeSession,
    keepSession,
    addSession,
  };
}

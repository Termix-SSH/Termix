import { isAskUsername } from "../shared/ask-username.js";
import { createLogger } from "../shared/logger.js";
import { ChannelOpenSerializer, type SSHSession } from "./session.js";
import type { FeatureContext } from "../types.js";

import type { SessionStore } from "./session-store.js";
import { endQuietly } from "../../utils/end-quietly.js";

/** The separate SSH connections a host to host copy runs on. */
export function createTransferConnections(
  ctx: FeatureContext,
  { sshSessions, verifySessionOwnership }: SessionStore,
) {
  const fileLogger = createLogger(ctx.log);
  function resolveBrowseHostId(
    browseSessionId: string,
    browseSession: SSHSession,
  ): number | undefined {
    if (browseSession.hostId) return browseSession.hostId;
    const parsed = Number.parseInt(browseSessionId, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  async function openDedicatedTransferSession(
    browseSessionId: string,
    dedicatedSessionId: string,
    userId: string,
    transferId: string,
    options?: { allowBrowseDisconnected?: boolean },
  ): Promise<SSHSession> {
    const browseSession = sshSessions[browseSessionId];
    if (!options?.allowBrowseDisconnected && !browseSession?.isConnected) {
      throw new Error("Browse SSH session not connected");
    }
    if (browseSession && !verifySessionOwnership(browseSession, userId)) {
      throw new Error("Session access denied");
    }

    const hostId = browseSession
      ? resolveBrowseHostId(browseSessionId, browseSession)
      : (() => {
          const parsed = Number.parseInt(browseSessionId, 10);
          return Number.isFinite(parsed) ? parsed : undefined;
        })();
    if (!hostId) {
      throw new Error("Cannot open transfer connection: unknown host");
    }

    // Asked once per file, so an open session only checks access again. Reading
    // the login writes an audit row each time.
    const existingSession = sshSessions[dedicatedSessionId];
    if (
      existingSession?.isConnected &&
      verifySessionOwnership(existingSession, userId)
    ) {
      const access = await ctx.asUser(userId, () =>
        ctx.hosts.checkAccess(hostId, "connect"),
      );
      if (!access.hasAccess) {
        throw new Error("Host not found for transfer connection");
      }
      if (existingSession.isConnected) return existingSession;
    }

    const resolved = await ctx.asUser(userId, () =>
      ctx.ssh.resolveHost(hostId),
    );
    if (!resolved) {
      throw new Error("Host not found for transfer connection");
    }
    // A "$ask" host transfers as the user the browse session logged in as.
    const host = isAskUsername(resolved.username)
      ? {
          ...resolved,
          username: sshSessions[browseSessionId ?? ""]?.username ?? "",
        }
      : resolved;
    if (!host.username || isAskUsername(host.username)) {
      throw new Error("Open the folder again to pick a username");
    }

    fileLogger.info("Opening dedicated transfer SSH session", {
      operation: "transfer_ssh_connect",
      transferId,
      browseSessionId,
      dedicatedSessionId,
      hostId,
      ip: host.ip,
      port: host.port,
      username: host.username,
    });

    // A copy runs detached from its request, so it acts as its user here.
    const connection = await ctx.asUser(userId, () =>
      ctx.ssh.connect(host, {
        purpose: "file-transfer",
        profile: "stream",
        timeoutMs: 60000,
        overrides: { tcpKeepAliveInitialDelay: 5000 },
      }),
    );
    const client = connection.client;

    const session: SSHSession = {
      client,
      isConnected: true,
      lastActive: Date.now(),
      activeOperations: 0,
      channelOpener: new ChannelOpenSerializer(),
      userId,
      ip: host.ip,
      port: host.port,
      hostId: host.id,
      username: host.username,
      transferDedicated: true,
      transferId,
      browseSessionId,
    };

    client.on("close", () => {
      fileLogger.info("Dedicated transfer SSH connection closed", {
        operation: "transfer_ssh_disconnected",
        transferId,
        dedicatedSessionId,
        browseSessionId,
        hostId,
      });
      const existing = sshSessions[dedicatedSessionId];
      if (existing) {
        existing.isConnected = false;
        closeDedicatedTransferSession(dedicatedSessionId);
      }
    });

    sshSessions[dedicatedSessionId] = session;
    return session;
  }

  function closeDedicatedTransferSession(sessionId: string): void {
    const session = sshSessions[sessionId];
    if (!session?.transferDedicated) return;

    fileLogger.info("Closing dedicated transfer SSH session", {
      operation: "transfer_ssh_close",
      sessionId,
      transferId: session.transferId,
      browseSessionId: session.browseSessionId,
    });

    try {
      if (session.sftp) {
        session.sftp.end();
        session.sftp = undefined;
      }
    } catch {
      // expected
    }
    session.sftpPending = undefined;

    endQuietly(session.client);

    clearTimeout(session.timeout);
    delete sshSessions[sessionId];
  }

  return { openDedicatedTransferSession, closeDedicatedTransferSession };
}

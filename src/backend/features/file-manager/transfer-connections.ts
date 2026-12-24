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
  async function openDedicatedTransferSession(
    browseSessionId: string,
    dedicatedSessionId: string,
    userId: string,
    transferId: string,
  ): Promise<SSHSession> {
    const browseSession = sshSessions[browseSessionId];
    if (browseSession && !verifySessionOwnership(browseSession, userId)) {
      throw new Error("Session access denied");
    }

    // The file manager names the session of a saved host after its id.
    const hostId =
      browseSession?.hostId || Number.parseInt(browseSessionId, 10);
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
          username: browseSession?.username ?? "",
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

    // A copy outlives its request, so it acts as its user here.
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
      session.isConnected = false;
      // A reset may have opened a new one under this id by now.
      if (sshSessions[dedicatedSessionId] === session)
        closeDedicatedTransferSession(dedicatedSessionId);
    });

    sshSessions[dedicatedSessionId] = session;
    return session;
  }

  function closeDedicatedTransferSession(sessionId: string): void {
    const session = sshSessions[sessionId];
    if (!session?.transferDedicated) return;
    session.isConnected = false;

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

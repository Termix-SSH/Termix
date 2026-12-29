import ssh2Pkg from "ssh2";

import { SSHAuthManager } from "./keyboard-prompt.js";
import { readTmuxSessionRef } from "./tmux-attach-plan.js";

import { cleanupAuthState } from "./connection-state.js";
import type {
  ConnectAttempt,
  ConnectToHostData,
  TerminalConnection,
} from "./terminal-connection.js";
import {
  onConnectionClose,
  onKeyboardInteractive,
  onConnectionError,
  onBanner,
} from "./connect-events.js";
import { onConnectionReady } from "./connect-ready.js";
import { openTransportAndConnect } from "./connect-transport.js";
import { prepareConnectConfig } from "./connect-prepare.js";
import { resolveAttemptCredentials, loadServerHost } from "./connect-host.js";
import { wakeBeforeConnect } from "./connect-wake.js";

const { Client } = ssh2Pkg;

export async function handleConnectToHost(
  c: TerminalConnection,
  data: ConnectToHostData,
) {
  const a = {} as ConnectAttempt;
  a.connectData = data;
  a.hostConfig = data.hostConfig;
  a.initialPath = data.initialPath;
  a.executeCommand = data.executeCommand;
  a.tmuxAttachSession = data.tmuxAttachSession;
  a.tmuxReattach = readTmuxSessionRef(data.tmuxReattach);
  a.id = a.hostConfig.id;
  a.hostSyncId = a.hostConfig.syncId;
  a.rawIp = a.hostConfig.ip;
  a.clientPort = a.hostConfig.port;
  a.clientUsername = a.hostConfig.username;
  a.password = a.hostConfig.password;
  a.key = a.hostConfig.key;
  a.keyPassword = a.hostConfig.keyPassword;
  a.keyType = a.hostConfig.keyType;
  a.authType = a.hostConfig.authType;
  a.credentialId = a.hostConfig.credentialId;
  a.clientIp = a.rawIp?.replace(/^\[|\]$/g, "").trim() || a.rawIp;
  a.ip = a.clientIp;
  a.port = a.clientPort;
  a.username = a.clientUsername;
  c.sshLogger.info("Resolving SSH host configuration", {
    operation: "terminal_host_resolve",
    sessionId: c.sessionId,
    userId: c.userId,
    hostId: a.id,
  });

  a.sendLog = (
    stage: string,
    level: string,
    message: string,
    details?: Record<string, unknown>,
  ) => {
    c.ws.send(
      JSON.stringify({
        type: "connection_log",
        data: { stage, level, message, details },
      }),
    );
  };

  if (
    !a.username ||
    typeof a.username !== "string" ||
    a.username.trim() === ""
  ) {
    c.sshLogger.error("Invalid username provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      ip: a.ip,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Invalid username provided",
      }),
    );
    return;
  }

  if (!a.ip || typeof a.ip !== "string" || a.ip.trim() === "") {
    c.sshLogger.error("Invalid IP provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      username: a.username,
    });
    c.ws.send(
      JSON.stringify({ type: "error", message: "Invalid IP provided" }),
    );
    return;
  }

  if (!a.port || typeof a.port !== "number" || a.port <= 0) {
    c.sshLogger.error("Invalid port provided", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      ip: a.ip,
      username: a.username,
      port: a.port,
    });
    c.ws.send(
      JSON.stringify({ type: "error", message: "Invalid port provided" }),
    );
    return;
  }

  if (c.isConnecting || c.isConnected) {
    c.sshLogger.warn("Connection already in progress or established", {
      operation: "ssh_connect",
      hostId: a.id,
      isConnecting: c.isConnecting,
      isConnected: c.isConnected,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Connection already in progress",
        code: "DUPLICATE_CONNECTION",
      }),
    );
    return;
  }

  c.isConnecting = true;
  c.sshConn = new Client();
  a.pendingConn = c.sshConn;

  a.sendLog("dns", "info", `Starting address resolution of ${a.ip}`);
  a.sendLog("tcp", "info", `Connecting to ${a.ip} port ${a.port}`);

  a.onConnectionTimeout = () => {
    if (c.sshConn && c.isConnecting && !c.isConnected) {
      c.sshLogger.error("SSH connection timeout", undefined, {
        operation: "ssh_connect",
        hostId: a.id,
        ip: a.ip,
        port: a.port,
        username: a.username,
      });
      c.ws.send(
        JSON.stringify({
          type: "error",
          message: "SSH connection timeout",
        }),
      );
      if (c.currentSessionId) {
        c.sessionManager.destroySession(c.currentSessionId);
        c.currentSessionId = null;
      }
      cleanupAuthState(c, a.connectionTimeout);
    }
  };

  // Reassigned when an auth provider's onBanner holds the connection open
  // (Tailscale SSH check mode), so the short connect timeout does not tear
  // down a connection the server is deliberately waiting on.
  a.connectionTimeout = setTimeout(a.onConnectionTimeout, 120000);

  a.bannerHoldPending = false;
  a.authRetries = 0;
  a.isAuthRetrying = false;
  a.prepared = null;
  a.connectTarget = null;
  a.clearOnlineStatus = null;

  a.resolvedHostData = null;

  if (!(await loadServerHost(c, a))) return;
  if (!(await wakeBeforeConnect(c, a))) return;

  // A host saved as "$ask" logs in as whoever the person typed. Only
  // people who can edit the host can save that, so it is their choice.
  if (!(await resolveAttemptCredentials(c, a))) return;

  // A provider can hold the handshake open pending an out-of-band step
  // (Tailscale SSH check mode delivers its re-auth URL as an auth banner,
  // then blocks while the user logs in via the browser).
  c.sshConn.on(
    "banner",
    c.bind((banner: string) => onBanner(c, a, banner)),
  );

  c.sshConn.on(
    "ready",
    c.bind(() => onConnectionReady(c, a)),
  );

  c.sshConn.on(
    "error",
    c.bind((err: Error) => onConnectionError(c, a, err)),
  );

  c.sshConn.on(
    "close",
    c.bind(() => onConnectionClose(c, a)),
  );

  a.sshAuthManager = new SSHAuthManager({
    ssh: c.ctx.ssh,
    log: c.sshLogger,
    userId: c.userId,
    ws: c.ws,
    hostId: a.id || 0,
    isKeyboardInteractive: c.isKeyboardInteractive,
    keyboardInteractiveFinish: c.keyboardInteractiveFinish,
    totpPromptSent: c.totpPromptSent,
    browserSignInId: c.browserSignInId,
    totpTimeout: c.totpTimeout,
    browserSignInTimeout: c.browserSignInTimeout,
    totpAttempts: 0,
  });

  c.sshConn.on(
    "keyboard-interactive",
    c.bind(
      (
        name: string,
        instructions: string,
        instructionsLang: string,
        prompts: import("ssh2").Prompt[],
        finish: (responses: string[]) => void,
      ) =>
        onKeyboardInteractive(
          c,
          a,
          name,
          instructions,
          instructionsLang,
          prompts,
          finish,
        ),
    ),
  );

  const target = await prepareConnectConfig(c, a);
  if (!target) return;

  if (!(await openTransportAndConnect(c, a, target))) return;
  c.sshConn.connect(a.connectConfig);
}

import ssh2Pkg from "ssh2";
import { readTmuxSessionRef } from "./tmux-attach-plan.js";
import {
  failAttempt,
  isCurrent,
  restartConnectTimer,
  sessionOf,
} from "./connection-state.js";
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
import { openTransport } from "./connect-transport.js";
import { prepareConnectConfig } from "./connect-prepare.js";
import { resolveAttemptCredentials, loadServerHost } from "./connect-host.js";
import { wakeBeforeConnect } from "./connect-wake.js";
import { KeyboardPrompts } from "./keyboard-prompt.js";

const { Client } = ssh2Pkg;

/** What is wrong with the address or login that was sent, or null. */
function badTarget(host: ConnectToHostData["hostConfig"]): string | null {
  const filled = (value: unknown) =>
    typeof value === "string" && value.trim() !== "";
  if (!filled(host.username)) return "Invalid username provided";
  if (!filled(host.ip)) return "Invalid IP provided";
  if (typeof host.port !== "number" || !(host.port > 0)) {
    return "Invalid port provided";
  }
  return null;
}

function createAttempt(
  c: TerminalConnection,
  data: ConnectToHostData,
): ConnectAttempt {
  const host = data.hostConfig;
  const clientIp = host.ip.replace(/^\[|\]$/g, "").trim() || host.ip;
  const a = {
    connectData: data,
    hostConfig: host,
    initialPath: data.initialPath,
    executeCommand: data.executeCommand,
    tmuxAttachSession: data.tmuxAttachSession,
    tmuxReattach: readTmuxSessionRef(data.tmuxReattach),
    id: host.id,
    hostSyncId: host.syncId,
    clientUsername: host.username,
    password: host.password,
    key: host.key,
    keyPassword: host.keyPassword,
    keyType: host.keyType,
    authType: host.authType,
    credentialId: host.credentialId,
    clientIp,
    ip: clientIp,
    port: host.port,
    username: host.username,
    conn: new Client(),
    ended: false,
    loggedIn: false,
    bannerHoldPending: false,
    authRetries: 0,
    isAuthRetrying: false,
    prepared: null,
    clearOnlineStatus: null,
    resolvedHostData: null,
    shellStream: null,
    jumpClient: null,
    boundSessionId: null,
  } as unknown as ConnectAttempt;
  a.sendLog = (stage, level, message, details) => {
    if (a.ended) return;
    c.ws.send(
      JSON.stringify({
        type: "connection_log",
        data: { stage, level, message, details },
      }),
    );
  };
  a.onConnectionTimeout = () => {
    c.sshLogger.error("SSH connection timeout", undefined, {
      operation: "ssh_connect",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      username: a.username,
    });
    failAttempt(c, a, { type: "error", message: "SSH connection timeout" });
  };
  return a;
}

export async function handleConnectToHost(
  c: TerminalConnection,
  data: ConnectToHostData,
) {
  const host = data.hostConfig;
  c.sshLogger.info("Resolving SSH host configuration", {
    operation: "terminal_host_resolve",
    userId: c.userId,
    hostId: host.id,
  });

  const problem = badTarget(host);
  if (problem) {
    c.sshLogger.error(problem, undefined, {
      operation: "ssh_connect",
      hostId: host.id,
      ip: host.ip,
      port: host.port,
      username: host.username,
    });
    c.ws.send(JSON.stringify({ type: "error", message: problem }));
    return;
  }

  if (c.attempt || sessionOf(c)) {
    c.sshLogger.warn("Connection already in progress or established", {
      operation: "ssh_connect",
      hostId: host.id,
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

  const a = createAttempt(c, data);
  c.attempt = a;
  // Moved on by a wake up, a question or a provider that holds the handshake.
  restartConnectTimer(a);
  try {
    await connect(c, a);
  } catch (error) {
    // Given up meanwhile: nobody is waiting for this one.
    if (!isCurrent(c, a)) return;
    throw error;
  }
}

async function connect(
  c: TerminalConnection,
  a: ConnectAttempt,
): Promise<void> {
  if (!(await loadServerHost(c, a)) || !isCurrent(c, a)) return;
  if (!(await wakeBeforeConnect(c, a))) return;
  // A host saved as "$ask" logs in as whoever the person typed. Only
  // people who can edit the host can save that, so it is their choice.
  if (!(await resolveAttemptCredentials(c, a)) || !isCurrent(c, a)) return;

  listen(c, a);
  if (!(await prepareConnectConfig(c, a))) return;
  if (!(await openTransport(c, a))) return;
  a.conn.connect(a.connectConfig);
}

function listen(c: TerminalConnection, a: ConnectAttempt): void {
  // A provider can hold the handshake open pending an out-of-band step
  // (Tailscale SSH check mode delivers its re-auth URL as an auth banner,
  // then blocks while the user logs in via the browser).
  a.conn.on(
    "banner",
    c.bind((banner: string) => onBanner(c, a, banner)),
  );
  a.conn.on(
    "ready",
    c.bind(() => onConnectionReady(c, a)),
  );
  a.conn.on(
    "error",
    c.bind((err: Error) => onConnectionError(c, a, err)),
  );
  a.conn.on(
    "close",
    c.bind(() => onConnectionClose(c, a)),
  );
  a.prompts = new KeyboardPrompts({
    ssh: c.ctx.ssh,
    log: c.sshLogger,
    userId: c.userId,
    ws: c.ws,
    hostId: a.id || 0,
    asked: c,
    isCurrent: () => isCurrent(c, a),
    giveUp: (message) => failAttempt(c, a, { type: "error", message }),
  });
  a.conn.on(
    "keyboard-interactive",
    c.bind((name, instructions, _lang, prompts, finish) =>
      onKeyboardInteractive(c, a, { name, instructions, prompts, finish }),
    ),
  );
}

import { authFollowUp } from "./helpers.js";
import {
  endAttempt,
  failAttempt,
  isCurrent,
  restartConnectTimer,
  sessionOf,
} from "./connection-state.js";
import type {
  ConnectAttempt,
  KeyboardRound,
  TerminalConnection,
} from "./terminal-connection.js";
import { explainHostKeyError } from "../../hosts/unsupported-key.js";

export function onConnectionClose(c: TerminalConnection, a: ConnectAttempt) {
  // The +password retry ends the socket before reconnecting; that close is
  // part of the retry, not a disconnect.
  if (a.isAuthRetrying) return;

  a.clearOnlineStatus?.();
  a.clearOnlineStatus = null;
  c.sshLogger.info("SSH connection closed", {
    operation: "terminal_ssh_disconnected",
    sessionId: a.boundSessionId,
    userId: c.userId,
    hostId: a.id,
  });
  // Ended on purpose, or its error was told already.
  if (a.ended) return;

  if (isCurrent(c, a) && a.loggedIn) {
    c.sshLogger.warn("SSH connection closed during shell initialization", {
      operation: "ssh_close_during_init",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      username: a.username,
    });
    failAttempt(c, a, {
      type: "error",
      message:
        "Connection closed during shell initialization. The server may have rejected the shell request.",
    });
    return;
  }

  const closed = { type: "disconnected", message: "Connection closed" };
  if (isCurrent(c, a)) {
    failAttempt(c, a, closed);
  } else if (
    a.boundSessionId &&
    c.sessionManager.getSession(a.boundSessionId)
  ) {
    // Whoever has the session open now, which can be another socket.
    c.sessionManager.broadcast(a.boundSessionId, closed);
    endAttempt(c, a);
  } else if (a.shellEndedHere && !c.attempt && !sessionOf(c)) {
    // Apps from before 27.1 wait for this after the shell ended.
    c.ws.send(JSON.stringify(closed));
  }
}

export function onKeyboardInteractive(
  c: TerminalConnection,
  a: ConnectAttempt,
  round: KeyboardRound,
): Promise<void> {
  clearTimeout(a.connectionTimeout);
  return a.prompts.handle(
    {
      ...round,
      finish: (responses) => {
        if (!isCurrent(c, a)) return;
        restartConnectTimer(a);
        round.finish(responses);
      },
    },
    // The dialed host carries the host settings that keyboard-interactive
    // handlers read.
    a.target,
  );
}

const PLAIN_ERRORS: Array<[string[], string]> = [
  [
    ["No matching key exchange algorithm"],
    "No compatible key exchange algorithm found. This may be due to an older SSH server or network device.",
  ],
  [
    ["No matching cipher"],
    "No compatible cipher found. This may be due to an older SSH server or network device.",
  ],
  [
    ["No matching MAC"],
    "No compatible MAC algorithm found. This may be due to an older SSH server or network device.",
  ],
  [["ENOTFOUND", "ENOENT"], "Could not resolve hostname or connect to server."],
  [
    ["ECONNREFUSED"],
    "Connection refused. The server may not be running or the port may be incorrect.",
  ],
  [
    ["ENETUNREACH"],
    "Network unreachable. Check your network configuration and routing.",
  ],
  [
    ["ETIMEDOUT"],
    "Connection timed out. Check your network connection and server availability.",
  ],
  [
    ["ECONNRESET", "EPIPE"],
    "Connection was reset. This may be due to network issues or server timeout.",
  ],
  [
    ["authentication failed", "Permission denied"],
    "Authentication failed. Please check your username and password/key.",
  ],
];

/** ssh2's error in words that say what to look at. */
export function plainError(message: string, ip: string): string {
  if (message.includes("ENETUNREACH") && ip.includes(":")) {
    return "SSH error: Network unreachable. IPv6 may not be available in this environment. If running in Docker, enable IPv6 in the Docker daemon and network configuration.";
  }
  const known = PLAIN_ERRORS.find(([parts]) =>
    parts.some((part) => message.includes(part)),
  );
  return `SSH error: ${known?.[1] ?? message}`;
}

export function needsPassphrase(message: string): boolean {
  return (
    message.includes("Cannot parse privateKey") &&
    message.includes("no passphrase")
  );
}

export const PASSPHRASE_REQUIRED = {
  type: "passphrase_required",
  message:
    "The SSH key is encrypted. Please enter the passphrase to unlock it.",
};

export async function onConnectionError(
  c: TerminalConnection,
  a: ConnectAttempt,
  err: Error,
) {
  if (a.ended) return;
  clearTimeout(a.connectionTimeout);
  explainHostKeyError(err);

  a.sendLog("error", "error", `Connection error: ${err.message}`);
  c.sshLogger.error("SSH connection error", err, {
    operation: "ssh_connect",
    hostId: a.id,
    ip: a.ip,
    port: a.port,
    username: a.username,
    authType: a.resolvedCredentials.authType,
    askedPerson: a.prompts.asked,
  });
  // An open shell ends with the close event that follows.
  if (!isCurrent(c, a)) return;

  // The provider decides what an auth failure means: clear a cached
  // certificate and ask for a new sign-in, retry once, or give up with
  // its own message.
  const followUp = await authFollowUp(a.prepared?.onAuthFailed, {
    error: err,
    retries: a.authRetries,
    canRetry: (a.dialed || !a.connectConfig.sock) && !a.bannerHoldPending,
    methodNotAvailable: false,
  });
  // The tab closed while the provider decided: nobody to connect for.
  if (!isCurrent(c, a)) return;

  if (followUp?.status === "interaction-required") {
    a.sendLog("auth", "error", followUp.message);
    failAttempt(c, a, {
      type: `${followUp.interaction}_auth_required`,
      hostId: a.id,
      message: followUp.message,
    });
    return;
  }

  if (needsPassphrase(err.message)) {
    a.sendLog(
      "auth",
      "error",
      "SSH key is encrypted but no passphrase was provided",
    );
    failAttempt(c, a, PASSPHRASE_REQUIRED);
    return;
  }

  if (followUp?.status === "retry") {
    a.authRetries++;
    a.sendLog("auth", "info", followUp.message);
    c.sshLogger.info("Retrying SSH auth with provider changes", {
      operation: "ssh_auth_retry",
      hostId: a.id,
      userId: c.userId,
    });
    restartConnectTimer(a);
    Object.assign(a.connectConfig, followUp.patch);
    if (a.dialed) a.connectConfig.sock = undefined;
    // ssh2's connect() ends an open socket and reconnects on close, keeping
    // every listener attached, so the same client can be reused here.
    a.isAuthRetrying = true;
    a.conn.connect(a.connectConfig);
    return;
  }

  if (followUp?.status === "error") {
    a.sendLog("auth", "error", followUp.message);
    failAttempt(c, a, { type: "error", message: followUp.message });
    return;
  }

  if (offersNoQuestions(a, err)) {
    a.sendLog(
      "auth",
      "error",
      "Server does not support keyboard-interactive authentication",
    );
    failAttempt(c, a, {
      type: "auth_method_not_available",
      message:
        "The server does not support keyboard-interactive authentication. Please provide credentials.",
    });
    return;
  }

  if (/authentication/i.test(err.message)) {
    c.authLogger.error("SSH authentication failed", err, {
      operation: "terminal_ssh_auth_failed",
      userId: c.userId,
      hostId: a.id,
      authType: a.resolvedCredentials.authType,
    });
    a.sendLog("auth", "error", `Authentication failed: ${err.message}`);
  } else {
    a.sendLog("error", "error", `Connection failed: ${err.message}`);
  }
  failAttempt(c, a, { type: "error", message: plainError(err.message, a.ip) });
}

/** A host with no saved login whose server never asked anything. */
function offersNoQuestions(a: ConnectAttempt, err: Error): boolean {
  return (
    a.resolvedCredentials.authType === "none" &&
    !a.prompts.asked &&
    err.message.includes("All configured authentication methods failed")
  );
}

export async function onBanner(
  c: TerminalConnection,
  a: ConnectAttempt,
  banner: string,
) {
  if (!a.prepared?.onBanner) return;
  // A provider in a plugin process answers with a Promise.
  const decision = await Promise.resolve(a.prepared.onBanner(banner)).catch(
    () => undefined,
  );
  // The login can be through, or given up, by the time it answers.
  if (!decision || a.loggedIn || !isCurrent(c, a)) return;

  const authType = a.prepared.authType;

  if (decision.action === "hold") {
    a.bannerHoldPending = true;
    restartConnectTimer(a, decision.timeoutMs);
    a.sendLog("auth", "info", decision.message);
    c.ws.send(
      JSON.stringify({
        type: `${authType}_check_required`,
        hostId: a.id,
        ...decision.details,
      }),
    );
    return;
  }

  if (a.bannerHoldPending) {
    a.bannerHoldPending = false;
    a.sendLog("auth", "info", `${authType} check completed`);
    c.ws.send(
      JSON.stringify({
        type: `${authType}_check_completed`,
        hostId: a.id,
        ...decision.details,
      }),
    );
  }
}

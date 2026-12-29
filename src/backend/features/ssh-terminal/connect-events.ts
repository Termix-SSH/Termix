import { authFollowUp } from "./helpers.js";
import { WebSocket } from "ws";

import { resetConnectionState, cleanupAuthState } from "./connection-state.js";
import type {
  ConnectAttempt,
  TerminalConnection,
} from "./terminal-connection.js";
import { explainHostKeyError } from "../../hosts/unsupported-key.js";

export function onConnectionClose(c: TerminalConnection, a: ConnectAttempt) {
  // The +password retry ends the socket before reconnecting; that close is
  // part of the retry, not a disconnect.
  if (a.isAuthRetrying) {
    return;
  }

  a.clearOnlineStatus?.();
  a.clearOnlineStatus = null;

  clearTimeout(a.connectionTimeout);
  c.sshLogger.info("SSH connection closed", {
    operation: "terminal_ssh_disconnected",
    sessionId: c.sessionId,
    userId: c.userId,
    hostId: a.id,
  });

  if (c.isDuplicateConnDiscarded) {
    cleanupAuthState(c, a.connectionTimeout);
    return;
  }

  if (c.isAwaitingAuthCredentials) {
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    return;
  }

  if (c.isShellInitializing || (c.isConnected && !c.sshStream)) {
    c.sshLogger.warn("SSH connection closed during shell initialization", {
      operation: "ssh_close_during_init",
      hostId: a.id,
      ip: a.ip,
      port: a.port,
      username: a.username,
      isShellInitializing: c.isShellInitializing,
      hasStream: !!c.sshStream,
    });
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(
        JSON.stringify({
          type: "error",
          message:
            "Connection closed during shell initialization. The server may have rejected the shell request.",
        }),
      );
    }
  } else {
    const closed = { type: "disconnected", message: "Connection closed" };
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(JSON.stringify(closed));
    }
    // A tab that reattached after a reload is told too, before the session
    // goes away with its participants.
    if (c.currentSessionId) {
      c.sessionManager.broadcast(
        c.currentSessionId,
        closed,
        (participant) => participant.ws !== c.ws,
      );
    }
  }
  if (c.currentSessionId) {
    c.sessionManager.destroySession(c.currentSessionId);
    c.currentSessionId = null;
  }
  cleanupAuthState(c, a.connectionTimeout);
}

export async function onKeyboardInteractive(
  c: TerminalConnection,
  a: ConnectAttempt,
  name: string,
  instructions: string,
  instructionsLang: string,
  prompts: import("ssh2").Prompt[],
  finish: (responses: string[]) => void,
) {
  if (a.connectionTimeout) {
    clearTimeout(a.connectionTimeout);
  }

  await a.sshAuthManager.handleKeyboardInteractive(
    name,
    instructions,
    instructionsLang,
    prompts,
    finish,
    a.resolvedCredentials as unknown as Parameters<
      typeof a.sshAuthManager.handleKeyboardInteractive
    >[5],
    // The resolved host carries the plugin host settings that
    // keyboard-interactive handlers read.
    a.connectTarget ?? a.hostConfig,
  );

  c.isKeyboardInteractive = a.sshAuthManager.context.isKeyboardInteractive;
  c.keyboardInteractiveFinish =
    a.sshAuthManager.context.keyboardInteractiveFinish;
  c.totpPromptSent = a.sshAuthManager.context.totpPromptSent;
  c.browserSignInId = a.sshAuthManager.context.browserSignInId;
  c.totpTimeout = a.sshAuthManager.context.totpTimeout;
  c.browserSignInTimeout = a.sshAuthManager.context.browserSignInTimeout;
}

export async function onConnectionError(
  c: TerminalConnection,
  a: ConnectAttempt,
  err: Error,
) {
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
    browserSignInId: c.browserSignInId,
    isKeyboardInteractive: c.isKeyboardInteractive,
    hasKeyboardInteractiveFinish: !!c.keyboardInteractiveFinish,
  });

  // The provider decides what an auth failure means: clear a cached
  // certificate and ask for a new sign-in, retry once, or give up with
  // its own message.
  const followUp = await authFollowUp(a.prepared?.onAuthFailed, {
    error: err,
    retries: a.authRetries,
    canRetry: !a.connectConfig.sock && !a.bannerHoldPending,
    methodNotAvailable: a.authMethodNotAvailable,
  });

  if (followUp?.status === "interaction-required") {
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    a.sendLog("auth", "error", followUp.message);
    c.ws.send(
      JSON.stringify({
        type: `${followUp.interaction}_auth_required`,
        hostId: a.id,
        message: followUp.message,
      }),
    );
    return;
  }

  if (
    err.message.includes("Cannot parse privateKey") &&
    err.message.includes("no passphrase")
  ) {
    a.sendLog(
      "auth",
      "error",
      "SSH key is encrypted but no passphrase was provided",
    );
    c.isAwaitingAuthCredentials = true;
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    c.ws.send(
      JSON.stringify({
        type: "passphrase_required",
        message:
          "The SSH key is encrypted. Please enter the passphrase to unlock it.",
      }),
    );
    return;
  }

  if (followUp?.status === "retry") {
    const client = c.sshConn;
    // The tab closed while the provider decided: nobody to connect for.
    if (!client) return;
    a.authRetries++;
    a.sendLog("auth", "info", followUp.message);
    c.sshLogger.info("Retrying SSH auth with provider changes", {
      operation: "ssh_auth_retry",
      hostId: a.id,
      userId: c.userId,
    });

    clearTimeout(a.connectionTimeout);
    a.connectionTimeout = setTimeout(
      a.onConnectionTimeout,
      (a.connectConfig.readyTimeout as number | undefined) ?? 120000,
    );

    Object.assign(a.connectConfig, followUp.patch);

    // ssh2's connect() ends an open socket and reconnects on close, keeping
    // every listener attached, so the same client can be reused here.
    a.isAuthRetrying = true;
    client.connect(a.connectConfig);
    return;
  }

  if (followUp?.status === "error") {
    a.sendLog("auth", "error", followUp.message);
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    c.ws.send(JSON.stringify({ type: "error", message: followUp.message }));
    return;
  }

  if (
    a.authMethodNotAvailable &&
    a.resolvedCredentials.authType === "none" &&
    !c.isKeyboardInteractive
  ) {
    a.sendLog(
      "auth",
      "error",
      "Server does not support keyboard-interactive authentication",
    );
    c.isAwaitingAuthCredentials = true;
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    c.ws.send(
      JSON.stringify({
        type: "auth_method_not_available",
        message:
          "The server does not support keyboard-interactive authentication. Please provide credentials.",
      }),
    );
    return;
  }

  if (
    a.resolvedCredentials.authType === "none" &&
    err.message.includes("All configured authentication methods failed") &&
    !c.isKeyboardInteractive
  ) {
    c.isAwaitingAuthCredentials = true;
    if (c.currentSessionId) {
      c.sessionManager.destroySession(c.currentSessionId);
      c.currentSessionId = null;
    }
    cleanupAuthState(c, a.connectionTimeout);
    c.ws.send(
      JSON.stringify({
        type: "auth_method_not_available",
        message:
          "The server does not support keyboard-interactive authentication. Please provide credentials.",
      }),
    );
    return;
  }

  if (
    c.isKeyboardInteractive &&
    c.keyboardInteractiveFinish &&
    err.message.includes("All configured authentication methods failed")
  ) {
    c.sshLogger.warn(
      "Authentication error during keyboard-interactive - SKIPPING cleanup, waiting for user response",
      {
        operation: "ssh_error_during_keyboard_interactive_skip_cleanup",
        hostId: a.id,
        error: err.message,
      },
    );
    resetConnectionState(c);
    return;
  }

  c.sshLogger.error("Proceeding with cleanup after error", {
    operation: "ssh_error_cleanup",
    hostId: a.id,
    error: err.message,
  });

  if (
    err.message.includes("authentication") ||
    err.message.includes("Authentication")
  ) {
    c.authLogger.error("SSH authentication failed", err, {
      operation: "terminal_ssh_auth_failed",
      sessionId: c.sessionId,
      userId: c.userId,
      hostId: a.id,
      authType: a.resolvedCredentials.authType,
    });
    a.sendLog("auth", "error", `Authentication failed: ${err.message}`);
  } else {
    a.sendLog("error", "error", `Connection failed: ${err.message}`);
  }

  let errorMessage = "SSH error: " + err.message;
  if (err.message.includes("No matching key exchange algorithm")) {
    errorMessage =
      "SSH error: No compatible key exchange algorithm found. This may be due to an older SSH server or network device.";
  } else if (err.message.includes("No matching cipher")) {
    errorMessage =
      "SSH error: No compatible cipher found. This may be due to an older SSH server or network device.";
  } else if (err.message.includes("No matching MAC")) {
    errorMessage =
      "SSH error: No compatible MAC algorithm found. This may be due to an older SSH server or network device.";
  } else if (
    err.message.includes("ENOTFOUND") ||
    err.message.includes("ENOENT")
  ) {
    errorMessage =
      "SSH error: Could not resolve hostname or connect to server.";
  } else if (err.message.includes("ECONNREFUSED")) {
    errorMessage =
      "SSH error: Connection refused. The server may not be running or the port may be incorrect.";
  } else if (err.message.includes("ENETUNREACH")) {
    const isIPv6 = a.ip && a.ip.includes(":");
    errorMessage = isIPv6
      ? "SSH error: Network unreachable. IPv6 may not be available in this environment. If running in Docker, enable IPv6 in the Docker daemon and network configuration."
      : "SSH error: Network unreachable. Check your network configuration and routing.";
  } else if (err.message.includes("ETIMEDOUT")) {
    errorMessage =
      "SSH error: Connection timed out. Check your network connection and server availability.";
  } else if (
    err.message.includes("ECONNRESET") ||
    err.message.includes("EPIPE")
  ) {
    errorMessage =
      "SSH error: Connection was reset. This may be due to network issues or server timeout.";
  } else if (
    err.message.includes("authentication failed") ||
    err.message.includes("Permission denied")
  ) {
    errorMessage =
      "SSH error: Authentication failed. Please check your username and password/key.";
  }

  c.ws.send(JSON.stringify({ type: "error", message: errorMessage }));
  if (c.currentSessionId) {
    c.sessionManager.destroySession(c.currentSessionId);
    c.currentSessionId = null;
  }
  cleanupAuthState(c, a.connectionTimeout);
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
  if (!decision) return;

  const authType = a.prepared.authType;

  if (decision.action === "hold") {
    a.bannerHoldPending = true;
    clearTimeout(a.connectionTimeout);
    a.connectionTimeout = setTimeout(a.onConnectionTimeout, decision.timeoutMs);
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

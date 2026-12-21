import type { TOTPResponseData } from "./terminal-connection.js";
import type { ConnectToHostData } from "./terminal-connection.js";
import { getErrorMessage } from "./helpers.js";
import { PluginSshInteractionError } from "../../plugins/sdk/backend.js";
import { isAtPasswordPrompt } from "../../../types/ssh-terminal/password-prompt.js";
import { stripAnsi } from "../../../types/ssh-terminal/password-prompt.js";
import type { TerminalConnection } from "./terminal-connection.js";
import { handleConnectToHost } from "./socket-connect.js";

export function cleanupAuthState(
  c: TerminalConnection,
  timeoutId?: NodeJS.Timeout,
) {
  if (timeoutId) {
    clearTimeout(timeoutId);
  }

  if (c.totpTimeout) {
    clearTimeout(c.totpTimeout);
    c.totpTimeout = null;
  }

  if (c.browserSignInTimeout) {
    clearTimeout(c.browserSignInTimeout);
    c.browserSignInTimeout = null;
  }

  c.sshStream = null;
  c.sshConn = null;
  c.lastJumpClient = null;

  resetConnectionState(c);
  c.isCleaningUp = false;
  c.isAwaitingAuthCredentials = false;
}

export function resetConnectionState(c: TerminalConnection) {
  c.isConnecting = false;
  c.isConnected = false;
  c.isKeyboardInteractive = false;
  c.keyboardInteractiveFinish = null;
  c.totpPromptSent = false;
  c.browserSignInId = null;
}

export function onTotpResponse(c: TerminalConnection, data: unknown) {
  const totpData = data as TOTPResponseData;
  if (c.keyboardInteractiveFinish && totpData?.code) {
    if (c.totpTimeout) {
      clearTimeout(c.totpTimeout);
      c.totpTimeout = null;
    }
    const totpCode = totpData.code;
    c.keyboardInteractiveFinish([totpCode]);
    c.keyboardInteractiveFinish = null;
    c.totpPromptSent = false;
  } else {
    c.sshLogger.warn("TOTP response received but no callback available", {
      operation: "totp_response_error",
      userId: c.userId,
      hasCallback: !!c.keyboardInteractiveFinish,
      hasCode: !!totpData?.code,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "TOTP authentication state lost. Please reconnect.",
      }),
    );
  }
}

export function onPasswordResponse(c: TerminalConnection, data: unknown) {
  const passwordData = data as TOTPResponseData;
  // A push-confirm prompt is answered with an empty string.
  if (c.keyboardInteractiveFinish && typeof passwordData?.code === "string") {
    if (c.totpTimeout) {
      clearTimeout(c.totpTimeout);
      c.totpTimeout = null;
    }
    const password = passwordData.code;
    c.keyboardInteractiveFinish([password]);
    c.keyboardInteractiveFinish = null;
  } else {
    c.sshLogger.warn("Password response received but no callback available", {
      operation: "password_response_error",
      userId: c.userId,
      hasCallback: !!c.keyboardInteractiveFinish,
      hasCode: !!passwordData?.code,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Password authentication state lost. Please reconnect.",
      }),
    );
  }
}

export function onReconnectWithCredentials(
  c: TerminalConnection,
  data: unknown,
) {
  const credentialsData = data as {
    cols: number;
    rows: number;
    hostConfig: ConnectToHostData["hostConfig"];
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  };

  if (!credentialsData?.hostConfig) {
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Missing host configuration",
      }),
    );
    return;
  }
  credentialsData.hostConfig.userId = c.userId;

  if (credentialsData.password) {
    credentialsData.hostConfig.password = credentialsData.password;
    credentialsData.hostConfig.authType = "password";
    (
      credentialsData.hostConfig as Record<string, unknown>
    ).userProvidedPassword = true;
  } else if (credentialsData.sshKey) {
    credentialsData.hostConfig.key = credentialsData.sshKey;
    credentialsData.hostConfig.keyPassword = credentialsData.keyPassword;
    credentialsData.hostConfig.authType = "key";
  } else if (credentialsData.keyPassword) {
    credentialsData.hostConfig.keyPassword = credentialsData.keyPassword;
  }

  c.isAwaitingAuthCredentials = false;
  if (c.currentSessionId) {
    c.sessionManager.destroySession(c.currentSessionId);
    c.currentSessionId = null;
  }
  cleanupAuthState(c);
  c.sshConn = null;
  c.sshStream = null;

  const reconnectData: ConnectToHostData = {
    ...c.lastConnectOptions,
    cols: credentialsData.cols,
    rows: credentialsData.rows,
    hostConfig: credentialsData.hostConfig,
  };

  handleConnectToHost(c, reconnectData).catch((error) => {
    const errMsg = getErrorMessage(error);
    if (
      errMsg.includes("Cannot parse privateKey") &&
      errMsg.includes("no passphrase")
    ) {
      c.isAwaitingAuthCredentials = true;
      c.ws.send(
        JSON.stringify({
          type: "passphrase_required",
          message:
            "The SSH key is encrypted. Please enter the passphrase to unlock it.",
        }),
      );
      return;
    }
    c.sshLogger.error("Failed to reconnect with credentials", error, {
      operation: "ssh_reconnect_with_credentials",
      userId: c.userId,
      hostId: credentialsData.hostConfig?.id,
      ip: credentialsData.hostConfig?.ip,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Failed to connect with provided credentials: " + errMsg,
      }),
    );
  });
}

export function onHostKeyResponse(_c: TerminalConnection) {}

export function onFillPassword(c: TerminalConnection, data: unknown) {
  const kind =
    (data as { kind?: unknown } | null)?.kind === "sudo" ? "sudo" : "login";
  void fillSavedPassword(c, kind).then((ok) =>
    c.ws.send(JSON.stringify({ type: "fill_password_result", ok })),
  );
}

export function onConnectToHost(c: TerminalConnection, data: unknown) {
  const connectData = data as ConnectToHostData;
  if (!connectData?.hostConfig) {
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Missing host configuration",
      }),
    );
    return;
  }
  connectData.hostConfig.userId = c.userId;
  c.lastConnectOptions = {
    initialPath: connectData.initialPath,
    executeCommand: connectData.executeCommand,
    tmuxAttachSession: connectData.tmuxAttachSession,
    tmuxReattach: connectData.tmuxReattach,
  };
  handleConnectToHost(c, connectData).catch((error) => {
    const errMsg = getErrorMessage(error);
    if (
      errMsg.includes("Cannot parse privateKey") &&
      errMsg.includes("no passphrase")
    ) {
      c.isAwaitingAuthCredentials = true;
      c.ws.send(
        JSON.stringify({
          type: "passphrase_required",
          message:
            "The SSH key is encrypted. Please enter the passphrase to unlock it.",
        }),
      );
      return;
    }
    c.sshLogger.error("Failed to connect to host", error, {
      operation: "ssh_connect",
      userId: c.userId,
      hostId: connectData.hostConfig?.id,
      ip: connectData.hostConfig?.ip,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message: "Failed to connect to host: " + errMsg,
      }),
    );
  });
}

export async function startAuthInteraction(
  c: TerminalConnection,
  interaction: string,
  hostId: number,
  payload: unknown,
): Promise<void> {
  await c.ctx.ssh.startInteraction(interaction, {
    hostId,
    socket: c.ws,
    requestOrigin: c.connection.requestOrigin,
    payload: (payload ?? {}) as Record<string, unknown>,
  });
}

export async function handleSignInMessage(
  c: TerminalConnection,
  type: string,
  data: unknown,
): Promise<boolean> {
  const match =
    /^([a-z0-9-]+)_(start_auth|cancel|auth_completed|auth_continue)$/.exec(
      type,
    );
  if (!match) return false;
  const [, name, action] = match;
  const payload = (data ?? {}) as Record<string, unknown>;
  const hostId = Number(payload.hostId);

  if (action === "start_auth") {
    try {
      await startAuthInteraction(c, name, hostId, payload);
    } catch (error) {
      c.sshLogger.error("Failed to start sign-in", error, {
        operation: "sign_in_start_error",
        interaction: name,
        userId: c.userId,
        hostId,
      });
      c.ws.send(
        JSON.stringify({
          type: `${name}_error`,
          requestId: "",
          hostId,
          error:
            error instanceof PluginSshInteractionError
              ? error.message
              : getErrorMessage(error, "Failed to start authentication"),
        }),
      );
    }
    return true;
  }

  if (action === "cancel") {
    try {
      await c.ctx.ssh.cancelInteraction(name, {
        requestId:
          typeof payload.requestId === "string" ? payload.requestId : undefined,
        hostId: Number.isInteger(hostId) ? hostId : undefined,
      });
      resetConnectionState(c);
    } catch (error) {
      c.sshLogger.error("Failed to cancel sign-in", error, {
        operation: "sign_in_cancel_error",
        interaction: name,
        userId: c.userId,
      });
    }
    return true;
  }

  if (action === "auth_continue") {
    if (name === c.browserSignInId && c.keyboardInteractiveFinish) {
      if (c.browserSignInTimeout) {
        clearTimeout(c.browserSignInTimeout);
        c.browserSignInTimeout = null;
      }
      c.keyboardInteractiveFinish([""]);
      c.keyboardInteractiveFinish = null;
      c.browserSignInId = null;
    }
    return true;
  }

  const completed = payload as {
    hostId: number;
    cols?: number;
    rows?: number;
    hostConfig?: ConnectToHostData["hostConfig"];
  };
  resetConnectionState(c);
  const reconnectConfig: ConnectToHostData = {
    cols: completed.cols || 80,
    rows: completed.rows || 24,
    hostConfig:
      completed.hostConfig ||
      ({
        id: completed.hostId,
        ip: "",
        port: 22,
        username: "",
        userId: c.userId,
      } as ConnectToHostData["hostConfig"]),
  };
  handleConnectToHost(c, reconnectConfig).catch((error) => {
    c.sshLogger.error("Failed to reconnect after sign-in", error, {
      operation: "sign_in_reconnect_error",
      interaction: name,
      userId: c.userId,
      hostId: completed.hostId,
    });
    c.ws.send(
      JSON.stringify({
        type: "error",
        message:
          "Failed to connect after authentication: " + getErrorMessage(error),
      }),
    );
  });
  return true;
}

export async function fillSavedPassword(
  c: TerminalConnection,
  kind: "sudo" | "login",
): Promise<boolean> {
  if (c.isJoiner || !c.currentSessionId) return false;
  const session = c.sessionManager.getSession(c.currentSessionId);
  if (!session || session.userId !== c.userId) return false;
  if (!isAtPasswordPrompt(stripAnsi(session.outputTail))) return false;
  const stream = session.sshStream ?? c.sshStream;
  if (!stream) return false;
  const host = (await c.ctx.ssh
    .resolveHost(session.hostId, {
      syncId: session.hostSyncId ?? null,
    } as { syncId?: string | null })
    .catch(() => null)) as {
    password?: unknown;
    sudoPassword?: unknown;
  } | null;
  const password =
    kind === "sudo"
      ? host?.sudoPassword || host?.password
      : host?.password || host?.sudoPassword;
  if (typeof password !== "string" || !password) return false;
  session.outputTail = "";
  stream.write(`${password}\n`);
  return true;
}

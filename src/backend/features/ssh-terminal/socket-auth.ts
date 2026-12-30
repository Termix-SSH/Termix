import { promptPassword } from "../shared/sudo.js";
import type {
  ConnectToHostData,
  TOTPResponseData,
  TerminalConnection,
} from "./terminal-connection.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { PluginSshInteractionError } from "../../plugins/sdk/backend.js";
import {
  isAtPasswordPrompt,
  stripAnsi,
} from "../../../types/ssh-terminal/password-prompt.js";
import { needsPassphrase, PASSPHRASE_REQUIRED } from "./connect-events.js";
import { handleConnectToHost } from "./socket-connect.js";
import {
  endAttempt,
  endConnection,
  sessionOf,
  takeQuestion,
} from "./connection-state.js";

export function onTotpResponse(c: TerminalConnection, data: unknown) {
  const code = (data as TOTPResponseData | null)?.code;
  answerQuestion(c, code || undefined, "TOTP");
}

export function onPasswordResponse(c: TerminalConnection, data: unknown) {
  // A push-confirm prompt is answered with an empty string.
  const code = (data as TOTPResponseData | null)?.code;
  answerQuestion(c, typeof code === "string" ? code : undefined, "Password");
}

function answerQuestion(
  c: TerminalConnection,
  text: string | undefined,
  kind: "TOTP" | "Password",
): void {
  // A browser round is answered in the browser, not by typing.
  const open = c.question && !c.question.signInId;
  if (open && text !== undefined) {
    takeQuestion(c)?.answer(text);
    return;
  }
  c.sshLogger.warn(`${kind} response received but nothing was asked`, {
    operation: "login_answer_unexpected",
    userId: c.userId,
    isAsking: !!open,
  });
  c.ws.send(
    JSON.stringify({
      type: "error",
      message: `${kind} authentication state lost. Please reconnect.`,
    }),
  );
}

/** Starts a connect and tells the client when it breaks unexpectedly. */
function startConnect(
  c: TerminalConnection,
  data: ConnectToHostData,
  failed: string,
): void {
  handleConnectToHost(c, data).catch((error) => {
    const message = getErrorMessage(error);
    if (c.attempt) endAttempt(c, c.attempt);
    if (needsPassphrase(message)) {
      c.ws.send(JSON.stringify(PASSPHRASE_REQUIRED));
      return;
    }
    c.sshLogger.error("Failed to connect to host", error, {
      operation: "ssh_connect",
      userId: c.userId,
      hostId: data.hostConfig.id,
      ip: data.hostConfig.ip,
    });
    c.ws.send(JSON.stringify({ type: "error", message: failed + message }));
  });
}

/** The host a client wants, or null after telling it that none was sent. */
function sentHost(
  c: TerminalConnection,
  data: { hostConfig?: ConnectToHostData["hostConfig"] } | null,
): ConnectToHostData["hostConfig"] | null {
  if (data?.hostConfig) return { ...data.hostConfig, userId: c.userId };
  c.ws.send(
    JSON.stringify({ type: "error", message: "Missing host configuration" }),
  );
  return null;
}

export function onReconnectWithCredentials(
  c: TerminalConnection,
  data: unknown,
) {
  const typed = data as {
    cols: number;
    rows: number;
    hostConfig: ConnectToHostData["hostConfig"];
    password?: string;
    sshKey?: string;
    keyPassword?: string;
  };
  const hostConfig = sentHost(c, typed);
  if (!hostConfig) return;

  if (typed.password) {
    hostConfig.password = typed.password;
    hostConfig.authType = "password";
    hostConfig.userTypedLogin = true;
  } else if (typed.sshKey) {
    hostConfig.key = typed.sshKey;
    hostConfig.keyPassword = typed.keyPassword;
    hostConfig.authType = "key";
    hostConfig.userTypedLogin = true;
  } else if (typed.keyPassword) {
    hostConfig.keyPassword = typed.keyPassword;
  }

  endConnection(c);
  startConnect(
    c,
    { ...c.lastConnectOptions, cols: typed.cols, rows: typed.rows, hostConfig },
    "Failed to connect with provided credentials: ",
  );
}

export function onFillPassword(c: TerminalConnection, data: unknown) {
  const kind =
    (data as { kind?: unknown } | null)?.kind === "sudo" ? "sudo" : "login";
  void fillSavedPassword(c, kind).then((ok) =>
    c.ws.send(JSON.stringify({ type: "fill_password_result", ok })),
  );
}

export function onConnectToHost(c: TerminalConnection, data: unknown) {
  const connectData = data as ConnectToHostData;
  const hostConfig = sentHost(c, connectData);
  if (!hostConfig) return;
  const { initialPath, executeCommand, tmuxAttachSession, tmuxReattach } =
    connectData;
  c.lastConnectOptions = {
    initialPath,
    executeCommand,
    tmuxAttachSession,
    tmuxReattach,
    zmodem: connectData.zmodem,
  };
  startConnect(
    c,
    { ...connectData, hostConfig },
    "Failed to connect to host: ",
  );
}

async function startSignIn(
  c: TerminalConnection,
  name: string,
  hostId: number,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await c.ctx.ssh.startInteraction(name, {
      hostId,
      socket: c.ws,
      requestOrigin: c.connection.requestOrigin,
      payload,
    });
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
}

async function cancelSignIn(
  c: TerminalConnection,
  name: string,
  hostId: number,
  payload: Record<string, unknown>,
): Promise<void> {
  if (c.attempt) endAttempt(c, c.attempt);
  try {
    await c.ctx.ssh.cancelInteraction(name, {
      requestId:
        typeof payload.requestId === "string" ? payload.requestId : undefined,
      hostId: Number.isInteger(hostId) ? hostId : undefined,
    });
  } catch (error) {
    c.sshLogger.error("Failed to cancel sign-in", error, {
      operation: "sign_in_cancel_error",
      interaction: name,
      userId: c.userId,
    });
  }
}

/** Connects again now that the browser step gave the host a login. */
function connectAfterSignIn(
  c: TerminalConnection,
  payload: Record<string, unknown>,
): void {
  const done = payload as {
    hostId: number;
    cols?: number;
    rows?: number;
    hostConfig?: ConnectToHostData["hostConfig"];
  };
  endConnection(c);
  startConnect(
    c,
    {
      ...c.lastConnectOptions,
      cols: done.cols || 80,
      rows: done.rows || 24,
      hostConfig: {
        ...(done.hostConfig ?? {
          id: done.hostId,
          ip: "",
          port: 22,
          username: "",
        }),
        userId: c.userId,
      },
    },
    "Failed to connect after authentication: ",
  );
}

/** The "<name>_start_auth" family, sent for a sign-in done in a browser. */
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
  if (action === "start_auth") await startSignIn(c, name, hostId, payload);
  else if (action === "cancel") await cancelSignIn(c, name, hostId, payload);
  else if (action === "auth_completed") connectAfterSignIn(c, payload);
  else if (c.question?.signInId === name) takeQuestion(c)?.answer("");
  return true;
}

async function fillSavedPassword(
  c: TerminalConnection,
  kind: "sudo" | "login",
): Promise<boolean> {
  const session = sessionOf(c);
  if (!session || session.userId !== c.userId) return false;
  const waits = () => isAtPasswordPrompt(stripAnsi(session.outputTail));
  if (!waits()) return false;
  const host = await c.ctx.ssh
    .resolveHost(session.hostId, { syncId: session.hostSyncId ?? null })
    .catch(() => null);
  const password = promptPassword(host, kind);
  // The prompt can be gone by now, and the password must not land in a shell.
  if (!password || !waits() || !session.sshStream) return false;
  session.outputTail = "";
  session.sshStream.write(`${password}\n`);
  return true;
}

import type { Request, Response } from "express";
import type { Client as SSHClient, Prompt } from "ssh2";
import type { PluginSshPromptChannel } from "../../plugins/sdk/backend.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";
import { getErrorMessage } from "../../utils/error-message.js";
import {
  hostKeyRefusalReason,
  hostKeyRefusalText,
  isHostKeyRefusal,
} from "../shared/host-key-refusal.js";
import type { FeatureLogger } from "../shared/logger.js";
import type {
  ConnectBody,
  ConnectLog,
  ConnectTarget,
} from "./connect-target.js";
import type { ConnectionStage } from "./host-identity.js";
import type { PendingTOTPSession } from "./session.js";
import type { SessionStore } from "./session-store.js";
import { pluginSsh } from "./ssh.js";

// Core's jump chain failure, matched by name so no core class is imported.
function isJumpHostChainError(error: unknown): boolean {
  return error instanceof Error && error.name === "JumpHostChainError";
}

/** Cosmetic only: whether the proxy step is worth a connection-log line. */
function hasSocks5Config(host: SshConnectHost): boolean {
  const chain = Array.isArray(host.socks5ProxyChain)
    ? host.socks5ProxyChain
    : [];
  return !!host.useSocks5 && (!!host.socks5Host || chain.length > 0);
}

/** Which step of connecting a failure belongs to, and how to say it. */
function describeConnectError(message: string): [ConnectionStage, string] {
  if (/ENOTFOUND|getaddrinfo/.test(message))
    return ["dns", `DNS resolution failed: ${message}`];
  if (/ECONNREFUSED|ETIMEDOUT/.test(message))
    return ["tcp", `TCP connection failed: ${message}`];
  if (/handshake|key exchange/.test(message))
    return ["handshake", `SSH handshake failed: ${message}`];
  if (/[Aa]uthentication/.test(message))
    return ["auth", `Authentication failed: ${message}`];
  if (isHostKeyRefusal(message))
    return ["handshake", hostKeyRefusalText(message)];
  return ["error", `SSH connection failed: ${message}`];
}

export interface ConnectLogin {
  req: Request;
  res: Response;
  body: ConnectBody;
  userId: string;
  target: ConnectTarget;
  client: SSHClient;
  /** From prepare, for ssh2. */
  config: Record<string, unknown>;
  store: SessionStore;
  log: ConnectLog;
  connectionLogs: unknown[];
  fileLogger: FeatureLogger;
}

/**
 * Logs in and answers the request once: signed in, refused, or a question
 * whose answer comes through the connect-totp and browser sign-in routes.
 */
export async function runConnectLogin(login: ConnectLogin): Promise<void> {
  const { res, body, target, client, config, log, connectionLogs } = login;
  const { store, fileLogger, userId } = login;
  const { sessionId, hostId, ip, port, username } = body;
  const { host } = target;
  const { sshSessions, pendingTOTPSessions, closeSession, addSession } = store;
  const ssh = pluginSsh();
  const credentialless = !ssh.requiresSecret(host.authType ?? "");
  let answered = false;

  /** Sends the one answer. False when it was sent before. */
  const answer = (reply: Record<string, unknown>, status = 200): boolean => {
    if (answered) return false;
    answered = true;
    res.status(status).json({ ...reply, connectionLogs });
    return true;
  };

  const parkForAnswer = (
    login: Pick<PendingTOTPSession, "finish" | "prompts" | "totpPromptIndex"> &
      Partial<PendingTOTPSession>,
  ) => {
    pendingTOTPSessions.set(sessionId, {
      client,
      config,
      createdAt: Date.now(),
      sessionId,
      hostId: host.id,
      ip,
      port,
      username,
      resolvedPassword: host.password ?? undefined,
      sudoPassword: target.sudoPassword,
      scpLegacy: target.scpLegacy,
      ...login,
      userId,
    });
  };

  client.on("ready", () => {
    if (answered) return;
    fileLogger.info("File manager SSH connection established", {
      operation: "file_ssh_connected",
      sessionId,
      userId,
      hostId: host.id,
      ip,
      port,
      username,
    });
    log("success", "connected", "SSH connection established successfully");
    log("success", "sftp_connected", "SFTP session established successfully");
    addSession(login.req, sessionId, {
      client,
      userId,
      ip,
      port,
      hostId: host.id,
      username,
      sudoPassword: target.sudoPassword,
      scpLegacy: target.scpLegacy,
    });
    answer({ status: "success", message: "SSH connection established" });
  });

  client.on("error", ({ message }) => {
    if (answered) return;
    fileLogger.error("SSH connection failed for file manager", {
      operation: "file_connect",
      sessionId,
      hostId,
      ip,
      port,
      username,
      error: message,
    });
    log("error", ...describeConnectError(message));
    if (
      message.includes("Cannot parse privateKey") &&
      message.includes("no passphrase")
    ) {
      answer({ status: "passphrase_required" });
    } else if (isHostKeyRefusal(message)) {
      // Trying again gets the same answer until someone accepts the new key.
      const reason = hostKeyRefusalReason(message);
      answer({ status: "host_key_changed", reason, message }, 409);
    } else if (
      credentialless &&
      /authentication|All configured authentication methods failed/.test(
        message,
      )
    ) {
      answer({ status: "auth_required", reason: "no_keyboard" });
    } else {
      answer({ status: "error", message: "Connection failed" }, 500);
    }
  });

  client.on("close", () => {
    fileLogger.info("File manager SSH connection closed", {
      operation: "file_ssh_disconnected",
      sessionId,
      userId,
      hostId,
    });
    // A reconnect may already hold this id with a new client.
    const current = sshSessions.get(userId, sessionId);
    if (current?.client !== client) return;
    current.isConnected = false;
    closeSession(current);
  });

  client.on(
    "keyboard-interactive",
    async (
      name: string,
      instructions: string,
      _instructionsLang: string,
      prompts: Prompt[],
      finish: (responses: string[]) => void,
    ) => {
      // A handler in a plugin process answers with a Promise.
      const decision = await Promise.resolve(
        ssh.classifyKeyboardInteractive({ name, instructions, prompts }, host),
      );
      const autoFinish = () =>
        finish(ssh.autoResponses(prompts, host.password ?? undefined));

      if (decision.kind === "auto") return finish(decision.responses);

      if (decision.kind === "browser") {
        if (answered) return;
        const { label, url, code } = decision;
        log("info", "sftp_auth", `${label} sign-in required`, { url });
        parkForAnswer({
          finish,
          prompts,
          totpPromptIndex: -1,
          isBrowserSignIn: true,
        });
        const wait = { requires_browser_sign_in: true, sessionId };
        return void answer({ ...wait, label, url, code });
      }

      const { promptIndex } = decision;
      const { prompt } = prompts[promptIndex];
      const asksPassword =
        decision.kind === "input" && /password/i.test(prompt);
      const isPush =
        decision.kind === "input" && (decision as { isPush?: boolean }).isPush;

      if (decision.kind === "input" && !isPush && !asksPassword)
        return autoFinish();
      if (asksPassword && credentialless) {
        if (answer({ status: "auth_required", reason: "no_keyboard" }))
          client.end();
        return;
      }
      if (answered || pendingTOTPSessions.get(userId, sessionId))
        return autoFinish();

      parkForAnswer({ finish, prompts, totpPromptIndex: promptIndex });
      if (!asksPassword)
        log("info", "sftp_auth", "TOTP verification required", { prompt });
      answer({
        requires_totp: true,
        sessionId,
        prompt,
        ...(asksPassword ? { isPassword: true } : {}),
      });
    },
  );

  // A jump host asking for TOTP answers through /connect-totp like the host.
  const jumpHostPrompt: PluginSshPromptChannel = {
    ask: (request) =>
      new Promise((resolve) => {
        if (
          (request.kind !== "totp" && request.kind !== "input") ||
          answered ||
          pendingTOTPSessions.get(userId, sessionId)
        ) {
          resolve(null);
          return;
        }
        const isInput = request.kind === "input";
        parkForAnswer({
          finish: (answers) => resolve(answers[0] ?? null),
          prompts: [
            { prompt: request.prompt, echo: isInput ? request.echo : false },
          ],
          totpPromptIndex: 0,
        });
        answer({
          requires_totp: true,
          sessionId,
          prompt: request.prompt,
          ...(isInput && !request.isPush ? { isPassword: true } : {}),
        });
      }),
  };

  const jumpHostCount = host.jumpHosts?.length ?? 0;
  logRoute(host, jumpHostCount, log);
  try {
    const transport = await ssh.openTransport(host, config, {
      prompt: jumpHostPrompt,
    });
    if (transport.via === "proxy")
      log("success", "proxy", "Proxy connected successfully");
    if (transport.jumpClient) {
      const jumpClient = transport.jumpClient as SSHClient;
      client.on("close", () => jumpClient.end());
    }
  } catch (error) {
    fileLogger.error("File manager transport failed", error, {
      operation: "file_transport",
      sessionId,
      hostId,
    });
    // Already answered with a jump host prompt: fail the pending verify.
    if (answered) return void client.emit("error", error as Error);
    const jumpFailed = isJumpHostChainError(error);
    const stage =
      jumpFailed || jumpHostCount > 0
        ? "jump"
        : hasSocks5Config(host)
          ? "proxy"
          : "tcp";
    log("error", stage, getErrorMessage(error));
    const text = jumpFailed
      ? "Failed to connect through jump hosts"
      : "Connection failed";
    return void answer({ error: text }, 500);
  }
  client.connect(config);
}

function logRoute(
  host: SshConnectHost,
  jumpHostCount: number,
  log: ConnectLog,
): void {
  const proxied = hasSocks5Config(host);
  if (jumpHostCount > 0) {
    if (proxied) log("info", "proxy", "Connecting via proxy + jump hosts");
    log("info", "jump", `Connecting via ${jumpHostCount} jump host(s)`);
  } else if (proxied) {
    log("info", "proxy", "Connecting via proxy", {
      proxyHost: host.socks5Host,
      proxyPort: host.socks5Port || 1080,
    });
  }
}

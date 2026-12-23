import type { Express } from "express";
import { isAskUsername, isValidLoginName } from "../shared/ask-username.js";
import { Client as SSHClient } from "ssh2";
import type { PluginSshPromptChannel } from "../../plugins/sdk/backend.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { pluginSsh } from "./ssh.js";
import {
  createConnectionLog,
  HostAddressMismatchError,
  HostNotOnThisServerError,
  HostLoginRequiredError,
  type ConnectionStage,
  type LogEntry,
} from "./host-identity.js";
import { createLogger, type FeatureLogger } from "../shared/logger.js";
import {
  hostAddressMismatch,
  resolveServerHostId,
} from "../shared/host-identity.js";
import {
  ChannelOpenSerializer,
  getSessionSftp,
  isSessionHeldByOther,
} from "./session.js";
import {
  hostKeyRefusalReason,
  hostKeyRefusalText,
  isHostKeyRefusal,
} from "../shared/host-key-refusal.js";
import { accessRefusalBody } from "../../hosts/connect-policy.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

import type { SessionStore } from "./session-store.js";
import { endQuietly } from "../../utils/end-quietly.js";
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

/**
 * The host id came from whichever database the client is displaying. If this
 * server has a different machine under that id, refuse rather than browse,
 * edit or delete files on the wrong host.
 */
function assertResolvedHost(
  clientIp: unknown,
  hostSyncId: string | null | undefined,
  resolvedHost: { ip?: string; loginRequired?: boolean } | null | undefined,
  hostId: number,
  userId: string,
  fileLogger: FeatureLogger,
): void {
  if (resolvedHost?.loginRequired === true) throw new HostLoginRequiredError();
  if (hostSyncId) {
    if (resolvedHost) return;
    fileLogger.error(
      "Refusing SFTP connection: host is not known to this server",
      undefined,
      { operation: "file_manager_host_sync_id_unknown", hostId, userId },
    );
    throw new HostNotOnThisServerError();
  }

  if (!hostAddressMismatch(clientIp, resolvedHost?.ip)) return;

  fileLogger.error(
    "Refusing SFTP connection: host id resolves to a different address here",
    undefined,
    {
      operation: "file_manager_host_id_mismatch",
      hostId,
      userId,
      clientIp,
      resolvedIp: resolvedHost?.ip,
    },
  );
  throw new HostAddressMismatchError();
}

export function registerConnectRoute(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const {
    sshSessions,
    pendingTOTPSessions,
    cleanupSession,
    scheduleSessionCleanup,
    logFileManagerActivity,
  } = store;
  const fileLogger = createLogger(ctx.log);
  /**
   * @openapi
   * /plugin-api/file-manager/connect:
   *   post:
   *     summary: Connect to SSH for file management
   *     description: Establishes an SSH/SFTP connection for file manager operations. Supports password, key-based, and keyboard-interactive authentication, as well as jump hosts and SOCKS5 proxies.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *               - ip
   *               - port
   *               - username
   *             properties:
   *               sessionId:
   *                 type: string
   *               hostId:
   *                 type: number
   *               ip:
   *                 type: string
   *               port:
   *                 type: number
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *               sshKey:
   *                 type: string
   *               keyPassword:
   *                 type: string
   *               authType:
   *                 type: string
   *                 enum: [password, key, none]
   *               credentialId:
   *                 type: number
   *               jumpHosts:
   *                 type: array
   *                 items:
   *                   type: object
   *                   properties:
   *                     hostId:
   *                       type: number
   *               useSocks5:
   *                 type: boolean
   *               socks5Host:
   *                 type: string
   *               socks5Port:
   *                 type: number
   *               socks5Username:
   *                 type: string
   *               socks5Password:
   *                 type: string
   *               socks5ProxyChain:
   *                 type: array
   *                 items:
   *                   type: object
   *     responses:
   *       200:
   *         description: SSH connection established, or requires TOTP or a browser sign-in.
   *       400:
   *         description: Missing required parameters or invalid SSH key format.
   *       401:
   *         description: Authentication required.
   *       500:
   *         description: SSH connection failed.
   */
  app.post("/connect", async (req, res) => {
    const {
      sessionId,
      hostId,
      syncId: hostSyncId,
      ip,
      port,
      username,
      password,
      sshKey,
      keyPassword,
      authType,
      credentialId,
      jumpHosts,
      useSocks5,
      socks5Host,
      socks5Port,
      socks5Username,
      socks5Password,
      socks5ProxyChain,
    } = req.body;

    const userId = ctx.currentActor();
    const connectionLogs: Array<Omit<LogEntry, "id" | "timestamp">> = [];

    connectionLogs.push(
      createConnectionLog(
        "info",
        "sftp_connecting",
        `Initiating SFTP connection to ${username}@${ip}:${port}`,
      ),
    );

    if (!userId) {
      fileLogger.error("SSH connection rejected: no authenticated user", {
        operation: "file_connect_auth",
        sessionId,
      });
      connectionLogs.push(
        createConnectionLog(
          "error",
          "sftp_auth",
          "Authentication required - no user session",
        ),
      );
      return res
        .status(401)
        .json({ error: "Authentication required", connectionLogs });
    }

    if (!sessionId || !ip || !username || !port) {
      fileLogger.warn("Missing SSH connection parameters for file manager", {
        operation: "file_connect",
        sessionId,
        hasIp: !!ip,
        hasUsername: !!username,
        hasPort: !!port,
      });
      connectionLogs.push(
        createConnectionLog(
          "error",
          "sftp_connecting",
          "Missing required connection parameters",
        ),
      );
      return res
        .status(400)
        .json({ error: "Missing SSH connection parameters", connectionLogs });
    }

    if (
      isSessionHeldByOther(
        sshSessions[sessionId],
        pendingTOTPSessions[sessionId],
        userId,
      )
    ) {
      return res
        .status(403)
        .json({ error: "Session access denied", connectionLogs });
    }

    if (sshSessions[sessionId]?.isConnected) {
      cleanupSession(sessionId);
    }

    if (pendingTOTPSessions[sessionId]) {
      endQuietly(pendingTOTPSessions[sessionId].client);
      delete pendingTOTPSessions[sessionId];
    }

    const client = new SSHClient();

    connectionLogs.push(
      createConnectionLog(
        "info",
        "sftp_auth",
        "Resolving authentication credentials",
      ),
    );

    let resolvedCredentials = {
      password,
      sshKey,
      keyPassword,
      authType,
      sudoPassword: undefined as string | undefined,
      certPublicKey: undefined as string | undefined,
    };
    let resolvedIp = ip;
    let resolvedPort = port;
    let resolvedUsername = username;
    let resolvedSshOptions: SshConnectHost["sshOptions"];
    let resolvedJumpHosts = jumpHosts;
    let resolvedScpLegacy = false;
    let resolvedUseSocks5 = useSocks5;
    let resolvedSocks5Host = socks5Host;
    let resolvedSocks5Port = socks5Port;
    let resolvedSocks5Username = socks5Username;
    let resolvedSocks5Password = socks5Password;
    let resolvedSocks5ProxyChain = socks5ProxyChain;
    let resolvedPortKnockSequence: unknown;

    const resolveFrom = async () => {
      const resolvedHost = await ctx.ssh.resolveHost(hostId, {
        syncId: hostSyncId,
        allowMissingLogin: true,
      });
      assertResolvedHost(
        ip,
        hostSyncId,
        resolvedHost,
        hostId,
        userId,
        fileLogger,
      );
      if (!resolvedHost) return;
      resolvedIp = resolvedHost.ip;
      resolvedPort = resolvedHost.port;
      resolvedUsername = resolvedHost.username;
      // A host saved as "$ask" logs in as whoever the person typed.
      if (isAskUsername(resolvedHost.username)) {
        const typed = String(username ?? "").trim();
        if (!isValidLoginName(typed)) {
          throw new Error("Type the username to log in as");
        }
        resolvedUsername = typed;
      }
      resolvedCredentials = {
        password: resolvedHost.password,
        sshKey: resolvedHost.key,
        keyPassword: keyPassword || resolvedHost.keyPassword,
        authType: resolvedHost.authType,
        sudoPassword: resolvedHost.sudoPassword as string | undefined,
        certPublicKey: resolvedHost.certPublicKey,
      };
      resolvedSshOptions = resolvedHost.sshOptions;
      resolvedScpLegacy =
        (await ctx.settings.getHost<boolean>(
          Number(resolvedHost.id),
          "scpLegacy",
        )) === true;
      if (resolvedHost.useSocks5) {
        resolvedUseSocks5 = resolvedHost.useSocks5;
        resolvedSocks5Host = resolvedHost.socks5Host;
        resolvedSocks5Port = resolvedHost.socks5Port;
        resolvedSocks5Username = resolvedHost.socks5Username;
        resolvedSocks5Password = resolvedHost.socks5Password;
        resolvedSocks5ProxyChain = resolvedHost.socks5ProxyChain;
      }
      resolvedPortKnockSequence = resolvedHost.portKnockSequence;
      if (
        (!resolvedJumpHosts || resolvedJumpHosts.length === 0) &&
        resolvedHost.jumpHosts &&
        resolvedHost.jumpHosts.length > 0
      ) {
        resolvedJumpHosts = resolvedHost.jumpHosts;
        connectionLogs.push(
          createConnectionLog(
            "info",
            "jump",
            `Loaded ${resolvedHost.jumpHosts.length} jump host(s) from server-side host data`,
          ),
        );
      }
      connectionLogs.push(
        createConnectionLog(
          "info",
          "sftp_auth",
          "Credentials resolved from server-side host data",
        ),
      );
    };

    if (hostId && userId && !password && !sshKey) {
      try {
        await resolveFrom();
      } catch (error) {
        if (
          error instanceof HostAddressMismatchError ||
          error instanceof HostNotOnThisServerError
        )
          throw error;
        fileLogger.warn(`Failed to resolve host credentials for ${hostId}`, {
          operation: "ssh_credentials",
          hostId,
          error: getErrorMessage(error),
        });
      }
    } else if (credentialId && hostId && userId) {
      try {
        await resolveFrom();
      } catch (error) {
        if (
          error instanceof HostAddressMismatchError ||
          error instanceof HostNotOnThisServerError
        )
          throw error;
        fileLogger.warn(`Failed to resolve credentials for host ${hostId}`, {
          operation: "ssh_credentials",
          hostId,
          credentialId,
          error: getErrorMessage(error),
        });
      }
    }

    let serverHostId = hostId;
    if (hostSyncId && userId) {
      const resolvedHost = await ctx.ssh.resolveHost(hostId, {
        syncId: hostSyncId,
        allowMissingLogin: true,
      });
      assertResolvedHost(
        ip,
        hostSyncId,
        resolvedHost,
        hostId,
        userId,
        fileLogger,
      );
      serverHostId = resolveServerHostId(hostId, resolvedHost) ?? hostId;
    }

    const effectiveAuthType =
      resolvedCredentials.authType ||
      (resolvedCredentials.sshKey
        ? "key"
        : resolvedCredentials.password
          ? "password"
          : undefined);
    if (!effectiveAuthType) {
      fileLogger.warn(
        "No valid authentication method provided for file manager",
        { operation: "file_connect", sessionId, hostId },
      );
      connectionLogs.push(
        createConnectionLog(
          "error",
          "sftp_auth",
          "No valid authentication method provided",
        ),
      );
      return res.status(400).json({
        error: "Either password or SSH key must be provided",
        connectionLogs,
      });
    }

    const connectTarget = {
      id: serverHostId,
      ip: resolvedIp,
      port: resolvedPort,
      username: resolvedUsername,
      userId,
      authType: effectiveAuthType,
      password: resolvedCredentials.password,
      key: resolvedCredentials.sshKey,
      keyPassword: resolvedCredentials.keyPassword,
      certPublicKey: resolvedCredentials.certPublicKey,
      sshOptions: resolvedSshOptions ?? null,
      jumpHosts: resolvedJumpHosts,
      useSocks5: resolvedUseSocks5,
      socks5Host: resolvedSocks5Host,
      socks5Port: resolvedSocks5Port,
      socks5Username: resolvedSocks5Username,
      socks5Password: resolvedSocks5Password,
      socks5ProxyChain: resolvedSocks5ProxyChain,
      portKnockSequence: resolvedPortKnockSequence,
    } as SshConnectHost;

    const ssh = pluginSsh();
    const prepared = await ssh.prepare(connectTarget, {
      purpose: "file-manager",
      profile: "session",
      client,
      serverHostId,
      // Someone opened the files themselves, so connect rules may ask.
      interactive: true,
      log: (level, message) =>
        connectionLogs.push(createConnectionLog(level, "sftp_auth", message)),
    });
    const config = prepared.config as Record<string, unknown>;

    if (prepared.outcome.status !== "ready") {
      const outcome = prepared.outcome;
      if (
        outcome.status === "error" &&
        outcome.code === "passphrase-required"
      ) {
        return res.json({ status: "passphrase_required", connectionLogs });
      }
      fileLogger.warn("File manager SSH auth could not be prepared", {
        operation: "file_connect",
        sessionId,
        hostId,
        authType: effectiveAuthType,
        error: outcome.message,
      });
      connectionLogs.push(
        createConnectionLog("error", "sftp_auth", outcome.message),
      );
      const refusal = accessRefusalBody(outcome);
      if (refusal) {
        return res.status(403).json({ ...refusal, connectionLogs });
      }
      if (outcome.status === "interaction-required") {
        return res.status(401).json({
          error: outcome.message,
          requiresAuthInteraction: outcome.interaction,
          ...(outcome.flag ? { [outcome.flag]: true } : {}),
          connectionLogs,
        });
      }
      return res.status(400).json({
        error:
          outcome.status === "error" && outcome.code === "invalid-key"
            ? "Invalid SSH key format"
            : outcome.message,
        connectionLogs,
      });
    }

    const credentialless = !ssh.requiresSecret(effectiveAuthType);

    let responseSent = false;

    connectionLogs.push(
      createConnectionLog("info", "dns", `Resolving DNS for ${ip}`),
    );
    connectionLogs.push(
      createConnectionLog("info", "tcp", `Connecting to ${ip}:${port}`),
    );
    connectionLogs.push(
      createConnectionLog("info", "handshake", "Initiating SSH handshake"),
    );
    connectionLogs.push(
      createConnectionLog(
        "info",
        "sftp_connecting",
        "Establishing SSH connection...",
      ),
    );

    client.on("ready", () => {
      if (responseSent) return;
      responseSent = true;
      fileLogger.info("File manager SSH connection established", {
        operation: "file_ssh_connected",
        sessionId,
        userId,
        hostId: serverHostId,
        ip,
        port,
        username,
      });
      connectionLogs.push(
        createConnectionLog(
          "success",
          "connected",
          "SSH connection established successfully",
        ),
      );
      connectionLogs.push(
        createConnectionLog(
          "success",
          "sftp_connected",
          "SFTP session established successfully",
        ),
      );
      sshSessions[sessionId] = {
        client,
        isConnected: true,
        lastActive: Date.now(),
        activeOperations: 0,
        channelOpener: new ChannelOpenSerializer(),
        userId,
        ip,
        port,
        hostId: serverHostId,
        username,
        sudoPassword: resolvedCredentials.sudoPassword,
        scpLegacy: resolvedScpLegacy,
      };
      scheduleSessionCleanup(sessionId);
      // Open SFTP now so the first listing does not pay for it; fallbacks stay lazy.
      void getSessionSftp(sshSessions[sessionId]).catch(() => {});

      if (userId) {
        void (async () => {
          await ctx.audit.record({
            request: req,
            action: "file_manager_connect",
            resourceType: "host",
            resourceId: serverHostId ? String(serverHostId) : undefined,
            resourceName: `${username}@${ip}:${port}`,
            success: true,
          });
        })();
      }

      res.json({
        status: "success",
        message: "SSH connection established",
        connectionLogs,
      });

      if (hostId && userId) {
        void logFileManagerActivity(hostId, userId, username, ip, port);
      }
    });

    client.on("error", (err) => {
      if (responseSent) return;
      responseSent = true;
      fileLogger.error("SSH connection failed for file manager", {
        operation: "file_connect",
        sessionId,
        hostId,
        ip,
        port,
        username,
        error: err.message,
      });

      let errorStage: ConnectionStage;
      if (
        err.message.includes("ENOTFOUND") ||
        err.message.includes("getaddrinfo")
      ) {
        errorStage = "dns";
        connectionLogs.push(
          createConnectionLog(
            "error",
            errorStage,
            `DNS resolution failed: ${err.message}`,
          ),
        );
      } else if (
        err.message.includes("ECONNREFUSED") ||
        err.message.includes("ETIMEDOUT")
      ) {
        errorStage = "tcp";
        connectionLogs.push(
          createConnectionLog(
            "error",
            errorStage,
            `TCP connection failed: ${err.message}`,
          ),
        );
      } else if (
        err.message.includes("handshake") ||
        err.message.includes("key exchange")
      ) {
        errorStage = "handshake";
        connectionLogs.push(
          createConnectionLog(
            "error",
            errorStage,
            `SSH handshake failed: ${err.message}`,
          ),
        );
      } else if (
        err.message.includes("authentication") ||
        err.message.includes("Authentication")
      ) {
        errorStage = "auth";
        connectionLogs.push(
          createConnectionLog(
            "error",
            errorStage,
            `Authentication failed: ${err.message}`,
          ),
        );
      } else if (isHostKeyRefusal(err.message)) {
        errorStage = "handshake";
        connectionLogs.push(
          createConnectionLog(
            "error",
            errorStage,
            hostKeyRefusalText(err.message),
          ),
        );
      } else {
        connectionLogs.push(
          createConnectionLog(
            "error",
            "error",
            `SSH connection failed: ${err.message}`,
          ),
        );
      }

      if (
        err.message.includes("Cannot parse privateKey") &&
        err.message.includes("no passphrase")
      ) {
        res.json({ status: "passphrase_required", connectionLogs });
      } else if (isHostKeyRefusal(err.message)) {
        // Trying again gets the same answer until someone accepts the new key.
        res.status(409).json({
          status: "host_key_changed",
          reason: hostKeyRefusalReason(err.message),
          message: err.message,
          connectionLogs,
        });
      } else if (
        credentialless &&
        (err.message.includes("authentication") ||
          err.message.includes("All configured authentication methods failed"))
      ) {
        res.json({
          status: "auth_required",
          reason: "no_keyboard",
          connectionLogs,
        });
      } else {
        res.status(500).json({
          status: "error",
          message: "Connection failed",
          connectionLogs,
        });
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
      const current = sshSessions[sessionId];
      if (!current || current.client !== client) return;
      current.isConnected = false;
      cleanupSession(sessionId);
    });

    const parkForAnswer = (
      finish: (responses: string[]) => void,
      prompts: Array<{ prompt: string; echo: boolean }>,
      promptIndex: number,
      isBrowserSignIn = false,
    ) => {
      pendingTOTPSessions[sessionId] = {
        client,
        finish,
        config,
        createdAt: Date.now(),
        sessionId,
        hostId: serverHostId,
        ip,
        port,
        username,
        userId,
        prompts,
        totpPromptIndex: promptIndex,
        resolvedPassword: resolvedCredentials.password,
        sudoPassword: resolvedCredentials.sudoPassword,
        scpLegacy: resolvedScpLegacy,
        totpAttempts: 0,
        ...(isBrowserSignIn ? { isBrowserSignIn: true } : {}),
      };
    };

    client.on(
      "keyboard-interactive",
      async (
        name: string,
        instructions: string,
        _instructionsLang: string,
        prompts: Array<{ prompt: string; echo: boolean }>,
        finish: (responses: string[]) => void,
      ) => {
        // A handler in a plugin process answers with a Promise.
        const decision = await Promise.resolve(
          ssh.classifyKeyboardInteractive(
            { name, instructions, prompts },
            connectTarget,
          ),
        );
        const autoFinish = () =>
          finish(ssh.autoResponses(prompts, resolvedCredentials.password));

        if (decision.kind === "auto") {
          finish(decision.responses);
          return;
        }

        if (decision.kind === "browser") {
          if (responseSent) return;
          responseSent = true;
          connectionLogs.push(
            createConnectionLog(
              "info",
              "sftp_auth",
              `${decision.label} sign-in required`,
              { url: decision.url },
            ),
          );
          parkForAnswer(finish, prompts, -1, true);
          res.json({
            requires_browser_sign_in: true,
            sessionId,
            label: decision.label,
            url: decision.url,
            code: decision.code,
            connectionLogs,
          });
          return;
        }

        const promptIndex = decision.promptIndex;
        const promptText = prompts[promptIndex].prompt;
        const isPasswordPrompt = /password/i.test(promptText);

        if (
          decision.kind === "input" &&
          !(decision as { isPush?: boolean }).isPush &&
          !isPasswordPrompt
        ) {
          autoFinish();
          return;
        }

        if (decision.kind === "input" && isPasswordPrompt && credentialless) {
          if (responseSent) return;
          responseSent = true;
          client.end();
          res.json({ status: "auth_required", reason: "no_keyboard" });
          return;
        }

        if (responseSent || pendingTOTPSessions[sessionId]) {
          autoFinish();
          return;
        }
        responseSent = true;
        parkForAnswer(finish, prompts, promptIndex);

        if (decision.kind === "input" && isPasswordPrompt) {
          res.json({
            requires_totp: true,
            sessionId,
            prompt: promptText,
            isPassword: true,
          });
          return;
        }

        connectionLogs.push(
          createConnectionLog(
            "info",
            "sftp_auth",
            "TOTP verification required",
            {
              prompt: promptText,
            },
          ),
        );
        res.json({
          requires_totp: true,
          sessionId,
          prompt: promptText,
          connectionLogs,
        });
      },
    );

    const jumpHostCount: number = Array.isArray(resolvedJumpHosts)
      ? resolvedJumpHosts.length
      : 0;

    if (jumpHostCount > 0) {
      if (hasSocks5Config(connectTarget)) {
        connectionLogs.push(
          createConnectionLog(
            "info",
            "proxy",
            "Connecting via proxy + jump hosts",
          ),
        );
      }
      connectionLogs.push(
        createConnectionLog(
          "info",
          "jump",
          `Connecting via ${jumpHostCount} jump host(s)`,
        ),
      );
    } else if (hasSocks5Config(connectTarget)) {
      connectionLogs.push(
        createConnectionLog("info", "proxy", "Connecting via proxy", {
          proxyHost: resolvedSocks5Host,
          proxyPort: resolvedSocks5Port || 1080,
        }),
      );
    }

    // A jump host asking for TOTP answers through /connect-totp like the host.
    const jumpHostPrompt: PluginSshPromptChannel = {
      ask: (request) =>
        new Promise((resolve) => {
          if (
            (request.kind !== "totp" && request.kind !== "input") ||
            responseSent ||
            pendingTOTPSessions[sessionId]
          ) {
            resolve(null);
            return;
          }
          responseSent = true;
          parkForAnswer(
            (answers) => resolve(answers[0] ?? null),
            [
              {
                prompt: request.prompt,
                echo: request.kind === "input" ? request.echo : false,
              },
            ],
            0,
          );
          res.json({
            requires_totp: true,
            sessionId,
            prompt: request.prompt,
            ...(request.kind === "input" && !request.isPush
              ? { isPassword: true }
              : {}),
            connectionLogs,
          });
        }),
    };

    try {
      const transport = await ssh.openTransport(connectTarget, config, {
        prompt: jumpHostPrompt,
      });
      if (transport.via === "proxy") {
        connectionLogs.push(
          createConnectionLog(
            "success",
            "proxy",
            "Proxy connected successfully",
          ),
        );
      }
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
      if (responseSent) {
        client.emit("error", error);
        return;
      }
      const stage =
        isJumpHostChainError(error) || jumpHostCount > 0 ? "jump" : "proxy";
      connectionLogs.push(
        createConnectionLog("error", stage, getErrorMessage(error)),
      );
      return res.status(500).json({
        error: isJumpHostChainError(error)
          ? "Failed to connect through jump hosts"
          : "Connection failed",
        connectionLogs,
      });
    }

    client.connect(config);
  });
}

import type { Express, Response } from "express";
import { Client as SSHClient } from "ssh2";
import { accessRefusalBody } from "../../hosts/connect-policy.js";
import { loginPromptFor } from "../../hosts/connect/login-prompt.js";
import { endQuietly } from "../../utils/end-quietly.js";
import { createLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";
import { runConnectLogin } from "./connect-login.js";
import {
  ConnectInputError,
  resolveConnectTarget,
  type ConnectBody,
  type ConnectLog,
  type ConnectTarget,
} from "./connect-target.js";
import { createConnectionLog } from "./host-identity.js";
import { isSessionHeldByOther } from "./session.js";
import type { SessionStore } from "./session-store.js";
import { pluginSsh } from "./ssh.js";

type PrepareOutcome = Awaited<
  ReturnType<ReturnType<typeof pluginSsh>["prepare"]>
>["outcome"];

/** Answers a login that could not be put together. */
function sendNotReady(
  res: Response,
  outcome: Exclude<PrepareOutcome, { status: "ready" }>,
  connectionLogs: unknown[],
): void {
  const refusal = accessRefusalBody(outcome);
  if (refusal) {
    res.status(403).json({ ...refusal, connectionLogs });
  } else if (outcome.status === "interaction-required") {
    res.status(401).json({
      error: outcome.message,
      requiresAuthInteraction: outcome.interaction,
      ...(outcome.flag ? { [outcome.flag]: true } : {}),
      connectionLogs,
    });
  } else {
    res.status(400).json({
      error:
        outcome.status === "error" && outcome.code === "invalid-key"
          ? "Invalid SSH key format"
          : outcome.message,
      connectionLogs,
    });
  }
}

export function registerConnectRoute(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const { sshSessions, pendingTOTPSessions, cleanupSession } = store;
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
   *               userTypedLogin:
   *                 type: boolean
   *                 description: The password or key was typed at a login prompt, so it beats the saved credential.
   *     responses:
   *       200:
   *         description: SSH connection established, or requires TOTP, a password (status auth_required) or a browser sign-in.
   *       400:
   *         description: Missing required parameters or invalid SSH key format.
   *       401:
   *         description: Authentication required.
   *       409:
   *         description: The host key is not trusted yet or has changed.
   *       500:
   *         description: SSH connection failed.
   */
  app.post("/connect", async (req, res) => {
    const body = req.body as ConnectBody;
    const { sessionId, hostId, ip, port, username } = body;
    const userId = ctx.currentActor();
    const connectionLogs: unknown[] = [];
    const log: ConnectLog = (...entry) =>
      void connectionLogs.push(createConnectionLog(...entry));
    const refuse = (status: number, error: string) =>
      res.status(status).json({ error, connectionLogs });

    log(
      "info",
      "sftp_connecting",
      `Initiating SFTP connection to ${username}@${ip}:${port}`,
    );
    if (!userId) {
      log("error", "sftp_auth", "Authentication required - no user session");
      return refuse(401, "Authentication required");
    }
    if (!sessionId || !ip || !username || !port) {
      log("error", "sftp_connecting", "Missing required connection parameters");
      return refuse(400, "Missing SSH connection parameters");
    }
    const waiting = pendingTOTPSessions[sessionId];
    if (isSessionHeldByOther(sshSessions[sessionId], waiting, userId))
      return refuse(403, "Session access denied");

    if (sshSessions[sessionId]?.isConnected) cleanupSession(sessionId);
    if (waiting) {
      endQuietly(waiting.client);
      delete pendingTOTPSessions[sessionId];
    }

    log("info", "sftp_auth", "Resolving authentication credentials");
    let target: ConnectTarget;
    try {
      target = await resolveConnectTarget(ctx, body, userId, log, fileLogger);
    } catch (error) {
      if (!(error instanceof ConnectInputError)) throw error;
      log("error", "sftp_auth", error.message);
      return refuse(400, error.message);
    }
    const { host } = target;
    if (!host.authType) {
      log("error", "sftp_auth", "No valid authentication method provided");
      return refuse(400, "Either password or SSH key must be provided");
    }

    const client = new SSHClient();
    const { config, outcome } = await pluginSsh().prepare(host, {
      purpose: "file-manager",
      profile: "session",
      client,
      serverHostId: host.id,
      // Someone opened the files themselves, so connect rules may ask.
      interactive: true,
      log: (level, message) => log(level, "sftp_auth", message),
    });
    if (outcome.status !== "ready") {
      const prompt = loginPromptFor(outcome);
      if (prompt) return res.json({ ...prompt, connectionLogs });
      fileLogger.warn("File manager SSH auth could not be prepared", {
        operation: "file_connect",
        sessionId,
        hostId,
        authType: host.authType,
        error: outcome.message,
      });
      log("error", "sftp_auth", outcome.message);
      return sendNotReady(res, outcome, connectionLogs);
    }

    log("info", "dns", `Resolving DNS for ${ip}`);
    log("info", "tcp", `Connecting to ${ip}:${port}`);
    log("info", "handshake", "Initiating SSH handshake");
    log("info", "sftp_connecting", "Establishing SSH connection...");
    await runConnectLogin({
      req,
      res,
      body,
      userId,
      target,
      client,
      config: config as Record<string, unknown>,
      store,
      log,
      connectionLogs,
      fileLogger,
    });
  });
}

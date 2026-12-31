import { isHostFailure } from "../shared/responses.js";
import type { Request, Response, Router } from "express";
import { answerConnect, startConnect } from "./connect.js";
import {
  getRuntimeLabel,
  listFormat,
  parseContainerList,
  parseRuntimeVersion,
} from "../../hosts/scripts/index.js";
import { containerCommand } from "./docker-cli.js";

const SUDO_FAILED_RE =
  /sudo: (?:a password is required|\d+ incorrect password|no password was provided|.*not in the sudoers|.*not allowed to)|Sorry, try again|sudo: (?:command )?not found/i;
const SUDO_FAILED_MESSAGE =
  "sudo refused the Docker command. Check the Run Docker setting and the saved Sudo Password of this host.";
import { readDockerHostSettings, withSudoPassword } from "./host-settings.js";
import { registerStacks } from "./stacks.js";
import { registerUpdates } from "./updates.js";
import { registerResourceRoutes } from "./resources.js";
import { registerCreate } from "./create.js";
import { registerDisk } from "./disk.js";
import { createRollbacks, registerRollbackRoutes } from "./rollback.js";
import type { DockerSession, DockerSessions } from "./sessions.js";
import {
  CONTAINER_ID_RE,
  connectionLog,
  type ConnectionLogLine,
} from "./helpers.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { HOST_LOGIN_REQUIRED_MESSAGE } from "../shared/host-identity.js";
import { type FeatureLogger } from "../shared/logger.js";
import type { FeatureContext } from "../types.js";
import type { SshConnectHost } from "../../hosts/connect/types.js";

export { listFormat, parseContainerList };

import { registerContainerRoutes } from "./container-routes.js";

interface Deps {
  ctx: FeatureContext;
  sessions: DockerSessions;
  log: FeatureLogger;
}

export function registerRoutes(router: Router, { ctx, sessions, log }: Deps) {
  router.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.use(ctx.rbac.require("use") as never);

  // Podman lacks a few things, and old versions more, so the UI hides them.
  const featuresOf = async (session: DockerSession) => {
    const podman = session.runtime === "podman";
    let restartPolicy = true;
    if (podman) {
      const help = await sessions
        .exec(session, containerCommand(session.cli, "update --help"))
        .catch(() => "");
      restartPolicy = /--restart\b/.test(help);
    }
    return {
      // Windows hosts have no sh for the scripts these need.
      create: !session.isWindows,
      diskUse: !session.isWindows,
      buildCache: !podman,
      restartPolicy,
    };
  };

  router.param("containerId", (_req, res, next, value) => {
    if (!CONTAINER_ID_RE.test(value)) {
      res.status(400).json({ error: "Invalid container ID" });
      return;
    }
    next();
  });

  const userOf = (res: Response): string | null => {
    const userId = ctx.currentActor();
    if (!userId) {
      res.status(401).json({ error: "Authentication required" });
      return null;
    }
    return userId;
  };

  /** The caller's live session for the path's sessionId, or an error reply. */
  // Buttons go through the same gate as every other surface, so they land in
  // run history and need host edit.
  const runAction = async (
    actionId: string,
    session: DockerSession,
    containerId: string,
    input?: Record<string, unknown>,
  ): Promise<void> => {
    const outcome = await ctx.operations.run(actionId, {
      hostId: session.hostId,
      resourceKey: containerId,
      input,
      confirmed: true,
    });
    if (outcome.status !== "success") {
      throw new Error(outcome.error ?? outcome.status);
    }
  };

  const refused = (error: unknown, res: Response): boolean => {
    const status = (error as { status?: unknown } | null)?.status;
    if (typeof status !== "number" || status < 400 || status >= 500) {
      return false;
    }
    res.status(status).json({
      success: false,
      error: getErrorMessage(error, "Not allowed"),
    });
    return true;
  };

  const sessionOf = (req: Request, res: Response): DockerSession | null => {
    const userId = userOf(res);
    if (!userId) return null;
    const sessionId = String(req.params.sessionId ?? "");
    if (sessions.getPending(sessionId)) {
      res.status(400).json({
        error: "Connection pending authentication",
        code: "AUTH_PENDING",
      });
      return null;
    }
    const session = sessions.get(sessionId, userId);
    if (!session) {
      res.status(400).json({
        error: "SSH session not found or not connected",
        code: "SESSION_GONE",
      });
      return null;
    }
    return session;
  };

  /**
   * @openapi
   * /plugin-api/docker/ssh/connect:
   *   post:
   *     summary: Establish SSH session for Docker
   *     description: Opens an SSH session to a host for Docker operations. When the host asks for a code, a browser sign-in or a password, the reply says so and the session waits for connect-totp or connect-browser-sign-in.
   *     tags:
   *       - Docker
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *               - hostId
   *             properties:
   *               sessionId:
   *                 type: string
   *               hostId:
   *                 type: integer
   *               userProvidedPassword:
   *                 type: string
   *               userProvidedSshKey:
   *                 type: string
   *               userProvidedKeyPassword:
   *                 type: string
   *     responses:
   *       200:
   *         description: Connected, or a prompt the user has to answer.
   *       400:
   *         description: Missing sessionId or hostId, or no login for this shared host.
   *       403:
   *         description: Docker is not enabled for this host, or the user lacks docker.use.
   *       404:
   *         description: Host not found.
   *       409:
   *         description: Another user holds this session id.
   *       422:
   *         description: The host answered with an error
   *       500:
   *         description: SSH connection failed.
   */
  router.post("/ssh/connect", async (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const {
      sessionId,
      hostId,
      userProvidedPassword,
      userProvidedSshKey,
      userProvidedKeyPassword,
    } = (req.body ?? {}) as Record<string, unknown>;
    const logs: ConnectionLogLine[] = [];

    if (typeof sessionId !== "string" || !sessionId || !hostId) {
      logs.push(
        connectionLog(
          "error",
          "docker_connecting",
          "Missing connection parameters",
        ),
      );
      return res
        .status(400)
        .json({ error: "Missing sessionId or hostId", connectionLogs: logs });
    }
    const numericHostId = Number(hostId);

    logs.push(
      connectionLog(
        "info",
        "docker_connecting",
        "Initiating Docker SSH connection",
      ),
    );

    try {
      const host = await ctx.ssh.resolveHost(numericHostId, {
        allowMissingLogin: true,
      });
      if (!host || host.loginRequired === true) {
        const [status, error] = host
          ? [400, HOST_LOGIN_REQUIRED_MESSAGE]
          : [404, "Host not found"];
        logs.push(connectionLog("error", "docker_connecting", error));
        return res.status(status).json({ error, connectionLogs: logs });
      }

      const settings = await readDockerHostSettings(ctx, numericHostId);
      if (!settings.enabled) {
        logs.push(
          connectionLog(
            "error",
            "docker_connecting",
            "Docker is not enabled for this host",
          ),
        );
        return res.status(403).json({
          error:
            "Docker is not enabled for this host. Enable it in Host Settings.",
          code: "DOCKER_DISABLED",
          connectionLogs: logs,
        });
      }

      if (settings.cliPathRefused) {
        logs.push(
          connectionLog(
            "warning",
            "docker_connecting",
            "The Docker CLI path for this host is not a plain absolute path, so it is ignored",
          ),
        );
      }

      const owner = sessions.ownerOf(sessionId);
      if (owner && owner !== userId) {
        return res.status(409).json({
          error: "This session id is in use",
          connectionLogs: logs,
        });
      }
      sessions.close(sessionId);
      logs.push(
        connectionLog(
          "info",
          "docker_auth",
          "Resolving authentication credentials",
        ),
      );

      const hasAuthOverride = [
        userProvidedPassword,
        userProvidedSshKey,
        userProvidedKeyPassword,
      ].some((value) => typeof value === "string" && value.length > 0);
      const target: SshConnectHost = hasAuthOverride ? { ...host } : host;
      if (typeof userProvidedPassword === "string" && userProvidedPassword) {
        target.password = userProvidedPassword;
        target.authType = "password";
      }
      if (typeof userProvidedSshKey === "string" && userProvidedSshKey) {
        target.key = userProvidedSshKey;
        target.authType = "key";
      }
      if (
        typeof userProvidedKeyPassword === "string" &&
        userProvidedKeyPassword
      ) {
        target.keyPassword = userProvidedKeyPassword;
      }

      const step = await startConnect(ctx, sessions, log, {
        sessionId,
        userId,
        host: target,
        runtime: settings.runtime,
        cli: await withSudoPassword(ctx, settings.cli, numericHostId, host),
        logs,
      });
      return res.status(step.status).json(step.body);
    } catch (error) {
      log.error("Docker SSH connection error", error, {
        hostId: numericHostId,
        userId,
      });
      logs.push(
        connectionLog(
          "error",
          "docker_connecting",
          `Connection error: ${getErrorMessage(error)}`,
        ),
      );
      if (!isHostFailure(error)) {
        return res
          .status(500)
          .json({ success: false, message: "Connection failed" });
      }
      return res.status(422).json({
        success: false,
        message: getErrorMessage(error),
        connectionLogs: logs,
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/docker/ssh/connect-totp:
   *   post:
   *     summary: Answer a verification prompt
   *     description: Sends the code (or password) the host asked for and waits for the next step of the connect.
   *     tags:
   *       - Docker
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *               - totpCode
   *             properties:
   *               sessionId:
   *                 type: string
   *               totpCode:
   *                 type: string
   *     responses:
   *       200:
   *         description: Connected, or another prompt.
   *       400:
   *         description: Session ID and code required, or the session is not waiting for a code.
   *       404:
   *         description: The connect expired.
   *       408:
   *         description: The host did not answer in time.
   */
  router.post("/ssh/connect-totp", async (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const { sessionId, totpCode } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof sessionId !== "string" || typeof totpCode !== "string") {
      return res
        .status(400)
        .json({ error: "Session ID and TOTP code required" });
    }
    const step = await answerConnect(
      sessions,
      sessionId,
      userId,
      "totp",
      totpCode.trim(),
    );
    return res.status(step.status).json(step.body);
  });

  /**
   * @openapi
   * /plugin-api/docker/ssh/connect-browser-sign-in:
   *   post:
   *     summary: Continue after a browser sign-in
   *     description: Continues a connect after the user finished signing in in the browser (an SSH gateway's approval, for example).
   *     tags:
   *       - Docker
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - sessionId
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Connected, or another prompt.
   *       400:
   *         description: Session ID required, or the session is not waiting for a browser sign-in.
   *       404:
   *         description: The connect expired.
   *       408:
   *         description: The host did not answer in time.
   */
  router.post("/ssh/connect-browser-sign-in", async (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const { sessionId } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "Session ID required" });
    }
    const step = await answerConnect(
      sessions,
      sessionId,
      userId,
      "browser",
      "",
    );
    return res.status(step.status).json(step.body);
  });

  /**
   * @openapi
   * /plugin-api/docker/ssh/disconnect:
   *   post:
   *     summary: Disconnect SSH session
   *     description: Closes the caller's Docker SSH session.
   *     tags:
   *       - Docker
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: SSH session disconnected.
   *       400:
   *         description: Session ID is required.
   */
  router.post("/ssh/disconnect", (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const { sessionId } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }
    const pending = sessions.getPending(sessionId);
    if (sessions.get(sessionId, userId) || pending?.userId === userId) {
      sessions.close(sessionId);
    }
    return res.json({ success: true, message: "SSH session disconnected" });
  });

  /**
   * @openapi
   * /plugin-api/docker/ssh/keepalive:
   *   post:
   *     summary: Keep SSH session alive
   *     description: Resets the idle timeout of the caller's Docker SSH session.
   *     tags:
   *       - Docker
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *     responses:
   *       200:
   *         description: Session keepalive successful.
   *       400:
   *         description: Session ID is required or session not found.
   */
  router.post("/ssh/keepalive", (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const { sessionId } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }
    const session = sessions.get(sessionId, userId);
    if (!session) {
      return res.status(400).json({
        error: "SSH session not found or not connected",
        connected: false,
      });
    }
    sessions.touch(session);
    return res.json({
      success: true,
      connected: true,
      lastActive: session.lastActive,
    });
  });

  /**
   * @openapi
   * /plugin-api/docker/ssh/status:
   *   get:
   *     summary: Check SSH session status
   *     description: Whether the caller's Docker SSH session is connected.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Session status.
   *       400:
   *         description: Session ID is required.
   */
  router.get("/ssh/status", (req, res) => {
    const userId = userOf(res);
    if (!userId) return;
    const sessionId = req.query.sessionId;
    if (typeof sessionId !== "string" || !sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }
    return res.json({
      success: true,
      connected: !!sessions.get(sessionId, userId),
    });
  });

  /**
   * @openapi
   * /plugin-api/docker/validate/{sessionId}:
   *   get:
   *     summary: Validate Docker availability
   *     description: Checks that the container runtime is installed and its daemon answers.
   *     tags:
   *       - Docker
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Docker availability status.
   *       400:
   *         description: SSH session not found or not connected.
   */
  router.get("/validate/:sessionId", async (req, res) => {
    const session = sessionOf(req, res);
    if (!session) return;
    const runtime = session.runtime;
    const label = getRuntimeLabel(runtime);

    await sessions.run(session, async () => {
      let version = "unknown";
      try {
        const output = await sessions.exec(
          session,
          containerCommand(session.cli, "--version", session.isWindows),
        );
        version = parseRuntimeVersion(output);
      } catch (error) {
        if (SUDO_FAILED_RE.test(getErrorMessage(error, ""))) {
          res.json({
            available: false,
            error: SUDO_FAILED_MESSAGE,
            code: "SUDO_FAILED",
            runtime,
          });
          return;
        }
        res.json({
          available: false,
          error: `${label} is not installed on this host.`,
          code: "NOT_INSTALLED",
          runtime,
        });
        return;
      }

      try {
        await sessions.exec(
          session,
          containerCommand(session.cli, "ps", session.isWindows),
        );
        res.json({
          available: true,
          version,
          runtime,
          features: await featuresOf(session),
        });
      } catch (error) {
        const message = getErrorMessage(error, "");
        if (SUDO_FAILED_RE.test(message)) {
          res.json({
            available: false,
            error: SUDO_FAILED_MESSAGE,
            code: "SUDO_FAILED",
            runtime,
          });
        } else if (message.includes("Cannot connect to the Docker daemon")) {
          res.json({
            available: false,
            error: `${label} daemon is not running or accessible`,
            code: "DAEMON_NOT_RUNNING",
            runtime,
          });
        } else if (message.includes("permission denied")) {
          res.json({
            available: false,
            error: `Permission denied accessing ${label}`,
            code: "PERMISSION_DENIED",
            runtime,
          });
        } else {
          res.json({
            available: false,
            error: message,
            code: "DOCKER_ERROR",
            runtime,
          });
        }
      }
    });
  });

  registerContainerRoutes(router, {
    sessions,
    log,
    sessionOf,
    refused,
    runAction,
  });

  const canChange = async (
    session: DockerSession,
    res: Response,
  ): Promise<boolean> => {
    const access = await ctx.hosts.checkAccess(session.hostId, "edit");
    if (access.hasAccess) return true;
    res.status(403).json({ error: "You need edit access to this host" });
    return false;
  };

  const rollbacks = createRollbacks(ctx, log);
  registerUpdates(router, {
    ctx,
    rollbacks,
    sessions,
    log,
    sessionOf,
    canChange,
  });
  registerRollbackRoutes(router, {
    rollbacks,
    sessions,
    log,
    sessionOf,
    canChange,
  });
  registerCreate(router, { ctx, sessions, log, sessionOf, canChange });
  registerDisk(router, { sessions, log, sessionOf, canChange });
  registerStacks(router, { ctx, sessions, log, sessionOf, canChange });
  registerResourceRoutes(router, {
    ctx,
    sessions,
    log,
    sessionOf,
    refused,
    canChange,
  });
}

import { launchNativeRdp } from "./native-rdp.js";
import net from "net";
import type { Request, Response, Router } from "express";

import type { GuacdOptions } from "./guacd-config.js";
import {
  recordingPolicy,
  REQUIRED_CODE,
  REQUIRED_MESSAGE,
} from "../session-recording/policy.js";
import {
  DEFAULT_PORT,
  ENABLE_KEY,
  isRemoteProtocol,
  readHostSettings,
} from "./host-settings.js";
import { registerMoonlightRoutes } from "./moonlight/routes.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { requestFromElectronMain } from "../../utils/electron-ipc-bridge.js";
import { parseObject } from "../../utils/values.js";

import {
  ADMIN_PERMISSION,
  normalizeGuacdAddress,
  readGuacdHost,
  writeGuacdHost,
} from "./guacd-host.js";
import {
  guacdOverridesFor,
  hostUsesGuacd,
  resolveTarget,
  type RouteDeps,
} from "./route-helpers.js";
import { actorOr401 } from "../shared/requests.js";
import { registerConnectRoutes } from "./connect-routes.js";

function probeGuacd({ host, port }: GuacdOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(3000);
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

export function registerRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, log, sessions } = deps;
  registerMoonlightRoutes(router, {
    ctx,
    log,
    enabled: deps.enabled,
    resolveTarget: (res, hostId) =>
      resolveTarget(ctx, res, hostId, "moonlight"),
  });

  const refuseWhenOff = async (res: Response): Promise<boolean> => {
    if (await deps.enabled()) return false;
    res.status(403).json({ error: "Remote Desktop is turned off" });
    return true;
  };

  /**
   * @openapi
   * /plugin-api/remote-desktop/live-sessions:
   *   get:
   *     summary: List my open remote desktop sessions
   *     description: The caller's RDP, VNC, Telnet and RustDesk sessions that are open on the server now.
   *     tags:
   *       - Remote Desktop
   *     responses:
   *       200:
   *         description: The open sessions, newest first.
   *       401:
   *         description: Not signed in.
   */
  router.get("/live-sessions", (_req: Request, res: Response) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    res.json(
      deps.sessions.listByOwner(userId).map((session) => ({
        id: session.guacamoleConnectionId,
        hostId: session.hostId,
        hostName: session.hostName,
        protocol: session.protocol,
        openedAt: session.openedAt,
      })),
    );
  });

  /**
   * @openapi
   * /plugin-api/remote-desktop/connection/{connectId}:
   *   get:
   *     summary: Look up guacd's id for a session
   *     description: Returns the guacamole connection id for a connect request, once guacd has opened it. Only the session's owner gets an answer.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: connectId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: The id, or null while guacd has not opened the session.
   *       401:
   *         description: Not signed in.
   */
  /**
   * @openapi
   * /plugin-api/remote-desktop/sessions/{sessionId}/recording:
   *   get:
   *     summary: Whether a session can be recorded and is recording
   *     description: >
   *       For the user who opened the session. available is false when
   *       the session does not run in the built-in engine.
   *     tags:
   *       - Remote Desktop
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: available, recording, and forced when an admin made recording required.
   *       401:
   *         description: Not signed in.
   *   post:
   *     summary: Start or stop recording a session
   *     description: Only the user who opened the session. A recording started partway through begins with the current screen.
   *     tags:
   *       - Remote Desktop
   *     parameters:
   *       - in: path
   *         name: sessionId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [on]
   *             properties:
   *               on:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Whether it is recording now.
   *       400:
   *         description: on is missing.
   *       403:
   *         description: Not the session owner.
   *       404:
   *         description: No such session in the built-in engine.
   *       409:
   *         description: Recording is required on this host, so it can't be stopped.
   */
  router.get(
    "/sessions/:sessionId/recording",
    async (req: Request, res: Response) => {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      const state = deps.recordingControl?.recordingState(
        String(req.params.sessionId),
        userId,
      );
      if (!state?.ok) {
        return res.json({ available: false, recording: false, forced: false });
      }
      res.json({
        available: true,
        recording: state.recording,
        forced: state.required,
      });
    },
  );

  router.post(
    "/sessions/:sessionId/recording",
    async (req: Request, res: Response) => {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      const on = req.body?.on;
      if (typeof on !== "boolean") {
        return res.status(400).json({ error: "on must be true or false" });
      }
      const control = deps.recordingControl;
      if (!control) return res.status(404).json({ error: "Session not found" });
      const result = await control.setRecording(
        String(req.params.sessionId),
        userId,
        on,
      );
      if ("error" in result) {
        return res.status(result.status).json({ error: result.error });
      }
      log.info(on ? "Session recording started" : "Session recording stopped", {
        operation: on ? "recording_manual_start" : "recording_manual_stop",
        sessionId: String(req.params.sessionId),
        userId,
      });
      res.json({ recording: result.recording });
    },
  );

  router.get("/connection/:connectId", (req: Request, res: Response) => {
    const userId = actorOr401(ctx, res);
    if (!userId) return;
    const session = sessions.byConnect(String(req.params.connectId));
    res.json({
      guacamoleConnectionId:
        session?.ownerUserId === userId ? session.guacamoleConnectionId : null,
    });
  });

  registerConnectRoutes(router, deps, refuseWhenOff);

  const parseHostId = (raw: unknown): number | null => {
    const hostId = Number(raw);
    return Number.isSafeInteger(hostId) && hostId > 0 ? hostId : null;
  };

  /**
   * @openapi
   * /plugin-api/remote-desktop/guacd-host/{hostId}:
   *   get:
   *     summary: Read a host's guacd address
   *     description: Returns the guacd address an admin set for this host, if any, and whether the caller may change it.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The address (empty when the host uses the global guacd) and canEdit.
   *       400:
   *         description: Invalid host ID.
   *       404:
   *         description: Host not found.
   */
  router.get("/guacd-host/:hostId", async (req: Request, res: Response) => {
    try {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      const hostId = parseHostId(req.params.hostId);
      if (!hostId) return res.status(400).json({ error: "Invalid host ID" });
      const access = await ctx.hosts.checkAccess(hostId, "view");
      if (!access.hasAccess) {
        return res.status(404).json({ error: "Host not found" });
      }
      const settings = await readHostSettings(ctx, hostId);
      const address = await readGuacdHost(
        ctx,
        hostId,
        settings.guacamoleConfig,
      );
      res.json({
        hostname: address?.hostname ?? "",
        port: address?.port ?? null,
        canEdit: await ctx.rbac.has(ADMIN_PERMISSION),
      });
    } catch (error) {
      log.error("Failed to read a host's guacd address", {
        operation: "guacd_host_read_error",
        error: getErrorMessage(error),
      });
      res.status(500).json({ error: "Failed to read the guacd address" });
    }
  });

  /**
   * @openapi
   * /plugin-api/remote-desktop/guacd-host/{hostId}:
   *   put:
   *     summary: Set a host's guacd address
   *     description: Sets or clears the guacd address this host's sessions use. Admins only, since it decides where the server opens a connection.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: path
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               hostname:
   *                 type: string
   *               port:
   *                 type: integer
   *     responses:
   *       200:
   *         description: Saved. Empty values clear it.
   *       400:
   *         description: Invalid host ID.
   *       403:
   *         description: Not an admin.
   *       404:
   *         description: Host not found or no edit access.
   */
  router.put("/guacd-host/:hostId", async (req: Request, res: Response) => {
    try {
      const userId = actorOr401(ctx, res);
      if (!userId) return;
      if (!(await ctx.rbac.has(ADMIN_PERMISSION))) {
        return res
          .status(403)
          .json({ error: "Only admins can set a host's guacd address" });
      }
      const hostId = parseHostId(req.params.hostId);
      if (!hostId) return res.status(400).json({ error: "Invalid host ID" });
      const access = await ctx.hosts.checkAccess(hostId, "edit");
      if (!access.hasAccess) {
        return res.status(404).json({ error: "Host not found" });
      }
      const address = normalizeGuacdAddress(req.body);
      await writeGuacdHost(ctx, hostId, address);
      res.json({
        hostname: address?.hostname ?? "",
        port: address?.port ?? null,
        canEdit: true,
      });
    } catch (error) {
      log.error("Failed to save a host's guacd address", {
        operation: "guacd_host_write_error",
        error: getErrorMessage(error),
      });
      res.status(500).json({ error: "Failed to save the guacd address" });
    }
  });

  /**
   * @openapi
   * /plugin-api/remote-desktop/status:
   *   get:
   *     summary: Remote Desktop status
   *     description: Whether Remote Desktop is turned on, which engine runs sessions (builtin or guacd), and with guacd whether it answers at the configured address. The built-in engine always reports a connected guacd so older clients still connect.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: query
   *         name: probe
   *         schema:
   *           type: string
   *         description: Set to 0 to skip dialing guacd.
   *       - in: query
   *         name: hostId
   *         schema:
   *           type: integer
   *         description: Saved host whose guacd settings should be checked; requires protocol and access to that host.
   *       - in: query
   *         name: protocol
   *         schema:
   *           type: string
   *           enum: [rdp, vnc, ard, telnet, rustdesk]
   *     responses:
   *       200:
   *         description: The status.
   *       500:
   *         description: The check failed.
   */
  router.get("/status", async (req: Request, res: Response) => {
    try {
      const enabled = await deps.enabled();
      let guacd = deps.guacd();
      let overrides: { guacdHost?: string; guacdPort?: number } = {};
      const rustdesk = req.query.protocol === "rustdesk";
      if (req.query.hostId !== undefined) {
        const userId = actorOr401(ctx, res);
        if (!userId) return;
        const hostId = Number(req.query.hostId);
        const protocol = req.query.protocol;
        if (
          !Number.isSafeInteger(hostId) ||
          hostId <= 0 ||
          !isRemoteProtocol(protocol)
        ) {
          return res.status(400).json({ error: "Invalid host ID or protocol" });
        }
        const target = await resolveTarget(ctx, res, hostId, protocol);
        if (!target) return;
        const settings = await readHostSettings(ctx, hostId);
        if (!settings[ENABLE_KEY[protocol]]) {
          return res
            .status(400)
            .json({ error: "Protocol is not enabled for this host" });
        }
        overrides = await guacdOverridesFor(
          ctx,
          hostId,
          settings.guacamoleConfig,
        );
        guacd = {
          host: overrides.guacdHost || guacd.host,
          port: overrides.guacdPort || guacd.port,
        };
      }
      if (rustdesk || !hostUsesGuacd(deps.engineMode(), overrides)) {
        // Old clients gate on guacd.status, so the built-in engine reports
        // itself as a connected guacd.
        return res.json({
          enabled,
          engine: "builtin",
          guacd: { host: "builtin", port: 0, status: "connected" },
          websocket: {
            path: "/plugin-ws/remote-desktop/display",
            status: "running",
          },
        });
      }
      const probe = enabled && req.query.probe !== "0";
      const reachable = probe ? await probeGuacd(guacd) : false;
      res.json({
        enabled,
        engine: "guacd",
        guacd: {
          host: guacd.host,
          port: guacd.port,
          status: reachable ? "connected" : "disconnected",
        },
        websocket: {
          path: "/plugin-ws/remote-desktop/display",
          status: "running",
        },
      });
    } catch (error) {
      log.error("Failed to check Remote Desktop status", {
        operation: "guac_status_error",
        error: getErrorMessage(error),
      });
      res.status(500).json({ error: "Failed to check status" });
    }
  });

  /**
   * @openapi
   * /plugin-api/remote-desktop/native-rdp:
   *   get:
   *     summary: Whether the native RDP client can be opened
   *     description: True only in the Windows desktop app.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     responses:
   *       200:
   *         description: Availability.
   *   post:
   *     summary: Open the native RDP client
   *     description: Opens the operating system's own RDP client (mstsc) for an address, without a .rdp file unless a setting needs one. The password is never passed; the client asks for it. Windows desktop app only.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required:
   *               - host
   *             properties:
   *               host:
   *                 type: string
   *               port:
   *                 type: integer
   *               username:
   *                 type: string
   *               domain:
   *                 type: string
   *               hostId:
   *                 type: integer
   *                 description: The saved host, to see if it has to be recorded.
   *               settings:
   *                 type: object
   *                 description: The host's RDP settings mstsc can use, like console, width, gateway-hostname or remote-app.
   *     responses:
   *       200:
   *         description: Whether the client opened, who to sign in as, and whether it needed a .rdp file.
   *       400:
   *         description: Missing host.
   *       403:
   *         description: An admin requires recording, which this client can't do.
   *       404:
   *         description: Not running in the desktop app.
   */
  router.get("/native-rdp", async (_req: Request, res: Response) => {
    res.json({
      available:
        (await ctx.desktop.local.available()) && process.platform === "win32",
    });
  });

  router.post("/native-rdp", async (req: Request, res: Response) => {
    if (!(await ctx.desktop.local.available())) {
      return res.status(404).json({ error: "Only in the desktop app" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.host !== "string" || !body.host) {
      return res.status(400).json({ error: "Missing host" });
    }
    try {
      const hostId = Number.isInteger(body.hostId)
        ? (body.hostId as number)
        : null;
      if ((await recordingPolicy(hostId)).required) {
        return res
          .status(403)
          .json({ error: REQUIRED_MESSAGE, code: REQUIRED_CODE });
      }
      const result = await launchNativeRdp(
        {
          host: body.host,
          port: Number(body.port) || DEFAULT_PORT.rdp,
          username:
            typeof body.username === "string" ? body.username : undefined,
          domain: typeof body.domain === "string" ? body.domain : undefined,
          settings: parseObject(body.settings) ?? undefined,
        },
        {
          dataDir: async () => ctx.files.dataDir(),
          open: (filePath) => ctx.desktop.local.fs.open(filePath),
          start: (target) =>
            requestFromElectronMain("open-remote-desktop", target),
        },
      );
      res.json(result);
    } catch (error) {
      res.json({ success: false, error: getErrorMessage(error) });
    }
  });
}

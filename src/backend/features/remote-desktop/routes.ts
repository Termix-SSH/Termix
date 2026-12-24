import { launchNativeRdp } from "./native-rdp.js";
import type { Request, Response, Router } from "express";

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

import { resolveTarget, type RouteDeps } from "./route-helpers.js";
import { actorOr401 } from "../shared/requests.js";
import { registerConnectRoutes } from "./connect-routes.js";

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
   *     summary: Look up the session id of a connect request
   *     description: Returns the session's id once its display is open. Only the session's owner gets an answer.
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
   *         description: The id, or null while the session is not open.
   *       401:
   *         description: Not signed in.
   */
  /**
   * @openapi
   * /plugin-api/remote-desktop/sessions/{sessionId}/recording:
   *   get:
   *     summary: Whether a session can be recorded and is recording
   *     description: For the user who opened the session. available is false when the session is not open.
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
   *         description: No such session.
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

  /**
   * @openapi
   * /plugin-api/remote-desktop/guacd-host/{hostId}:
   *   get:
   *     summary: Read a host's guacd address
   *     description: Always empty. guacd is gone since 27.1, and only desktop apps from before that still ask.
   *     deprecated: true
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
   *         description: An empty address, and canEdit false.
   *       400:
   *         description: Invalid host id.
   *       401:
   *         description: Not signed in.
   *       403:
   *         description: The caller may not use Remote Desktop.
   *       404:
   *         description: Host not found.
   */
  router.get(
    "/guacd-host/:hostId",
    ctx.rbac.require("sessions") as never,
    async (req: Request, res: Response) => {
      if (!actorOr401(ctx, res)) return;
      const hostId = Number(req.params.hostId);
      if (!Number.isSafeInteger(hostId) || hostId < 1)
        return res.status(400).json({ error: "Invalid host ID" });
      const access = await ctx.hosts.checkAccess(hostId, "view");
      if (!access.hasAccess) {
        return res.status(404).json({ error: "Host not found" });
      }
      res.json({ hostname: "", port: null, canEdit: false });
    },
  );

  /**
   * @openapi
   * /plugin-api/remote-desktop/status:
   *   get:
   *     summary: Remote Desktop status
   *     description: Whether Remote Desktop is turned on. engine is always builtin, and guacd always reads connected, which apps from before 27.1 check before they connect.
   *     tags:
   *       - Remote Desktop
   *     security:
   *       - bearerAuth: []
   *     parameters:
   *       - in: query
   *         name: hostId
   *         schema:
   *           type: integer
   *         description: Also checks that the caller can open this host with protocol.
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
      }
      // Apps from before 27.1 connect only when guacd reads connected.
      res.json({
        enabled,
        engine: "builtin",
        guacd: { host: "builtin", port: 0, status: "connected" },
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

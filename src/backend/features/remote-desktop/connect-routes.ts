import type { Request, Response, Router } from "express";
import { getErrorMessage } from "../../utils/error-message.js";
import { actorOr401 } from "../shared/requests.js";
import { ConnectProblem } from "./connect-problem.js";
import { quickConnect } from "./quick-connect.js";
import { resolveTarget, type RouteDeps } from "./route-helpers.js";
import { connectSavedHost, readProtocol } from "./saved-host.js";

/** What the page may do with the session's content. The engine checks too. */
function sessionLimits(config: Record<string, unknown>) {
  const on = (key: string) => String(config[key]) === "true";
  return {
    copy: !on("disable-copy"),
    download: !on("disable-download"),
    upload: !on("disable-upload"),
    drive: on("enable-drive"),
  };
}

type Body = Record<string, unknown>;

/** Opening a session: the two ways a client asks for a connection. */
export function registerConnectRoutes(
  router: Router,
  deps: RouteDeps,
  refuseWhenOff: (res: Response) => Promise<boolean>,
): void {
  const { ctx, log } = deps;

  const fail = (res: Response, error: unknown, operation: string) => {
    if (error instanceof ConnectProblem) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    log.error("Failed to generate a connection token", {
      operation,
      error: getErrorMessage(error),
    });
    res.status(500).json({ error: "Failed to generate connection token" });
  };

  /**
   * @openapi
   * /plugin-api/remote-desktop/token:
   *   post:
   *     summary: Mint a connection token for an address
   *     description: Creates an encrypted token for connection details the caller supplies, used by Quick Connect. No saved host is involved.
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
   *               - type
   *               - hostname
   *             properties:
   *               type:
   *                 type: string
   *                 enum: [rdp, vnc, ard, telnet, rustdesk]
   *               hostname:
   *                 type: string
   *                 description: The address, or for RustDesk the device ID.
   *               port:
   *                 type: integer
   *               username:
   *                 type: string
   *               password:
   *                 type: string
   *               domain:
   *                 type: string
   *               rustdeskIdServer:
   *                 type: string
   *                 description: RustDesk only. Your own ID server; blank uses the admin's or the public one.
   *               rustdeskRelayServer:
   *                 type: string
   *               rustdeskKey:
   *                 type: string
   *               rustdeskAllowPlain:
   *                 type: boolean
   *                 description: RustDesk only. Accept a direct session the device does not encrypt.
   *               rustdeskCodecs:
   *                 type: string
   *                 description: RustDesk only. Video codecs the browser can decode, comma separated.
   *               promptedCode:
   *                 type: string
   *                 description: RustDesk only. The device's two factor code.
   *               gateway-hostname:
   *                 type: string
   *                 description: RDP only. The RD Gateway to go through. gateway-port, gateway-username, gateway-password and gateway-domain go with it; without a user name the host's login is used.
   *               gatewayCertificate:
   *                 type: string
   *                 description: RDP only. SHA-256 fingerprint of the RD Gateway certificate the person trusted.
   *               gatewayConsent:
   *                 type: string
   *                 description: RDP only. SHA-256 of the RD Gateway message the person accepted.
   *               canAnswerGateway:
   *                 type: boolean
   *                 description: RDP only. The client shows the RD Gateway's questions. Without it a gateway message is accepted and logged.
   *               h264:
   *                 type: boolean
   *                 description: RDP only. The client decodes H.264 and draws the remote graphics itself. Without it the server draws the picture.
   *               canUseMicrophone:
   *                 type: boolean
   *                 description: RDP only. The client can send its microphone. Without it a host with the microphone on connects without one.
   *     responses:
   *       200:
   *         description: The encrypted token, and limits (copy, download, upload, drive) that say what the session may do.
   *       400:
   *         description: Missing or invalid fields.
   *       403:
   *         description: Remote Desktop is turned off.
   *       500:
   *         description: Server error.
   */
  router.post(
    "/token",
    ctx.rbac.require("sessions") as never,
    async (req: Request, res: Response) => {
      try {
        if (await refuseWhenOff(res)) return;
        const userId = actorOr401(ctx, res);
        if (!userId) return;
        const { token, config } = await quickConnect(
          deps,
          userId,
          (req.body ?? {}) as Body,
        );
        res.json({
          token,
          // The session itself says so. Older apps read this field.
          recorded: false,
          limits: sessionLimits(config),
        });
      } catch (error) {
        fail(res, error, "guac_token_error");
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/remote-desktop/connect-host/{hostId}:
   *   post:
   *     summary: Mint a connection token for a saved host
   *     description: Resolves the host's RDP, VNC, ARD, Telnet or RustDesk login for the caller (a shared recipient gets only what was shared with them), opens a jump tunnel when the host has jump hosts, and returns an encrypted token.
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
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               protocol:
   *                 type: string
   *                 enum: [rdp, vnc, ard, telnet, rustdesk]
   *               promptedUsername:
   *                 type: string
   *               promptedPassword:
   *                 type: string
   *               promptedDomain:
   *                 type: string
   *               canAsk:
   *                 type: boolean
   *                 description: The client can show a login prompt. When the saved credential has no password, the reply is needsLogin and it asks again with the prompted fields.
   *               promptedCode:
   *                 type: string
   *                 description: RustDesk only. The device's two factor code.
   *               rustdeskCodecs:
   *                 type: string
   *                 description: RustDesk only. Video codecs the browser can decode, comma separated.
   *               tabInstanceId:
   *                 type: string
   *               quality:
   *                 type: string
   *                 enum: [auto, high, low]
   *                 description: Picture quality for this session only.
   *               sound:
   *                 type: boolean
   *                 description: false turns RDP or RustDesk sound off for this session only.
   *               gatewayCertificate:
   *                 type: string
   *                 description: RDP only. SHA-256 fingerprint of the RD Gateway certificate the person trusted. Saved on the host when the caller may edit it.
   *               gatewayConsent:
   *                 type: string
   *                 description: RDP only. SHA-256 of the RD Gateway message the person accepted.
   *               canAnswerGateway:
   *                 type: boolean
   *                 description: RDP only. The client shows the RD Gateway's questions. Without it a gateway message is accepted and logged.
   *               h264:
   *                 type: boolean
   *                 description: RDP only. The client decodes H.264 and draws the remote graphics itself. Without it the server draws the picture.
   *               canUseMicrophone:
   *                 type: boolean
   *                 description: RDP only. The client can send its microphone. Without it a host with the microphone on connects without one.
   *               hostCertificates:
   *                 type: object
   *                 additionalProperties:
   *                   type: string
   *                 description: RDP and VNC. SHA-256 fingerprints of the host certificates the person trusted, by host name. Saved on the host when the caller may edit it.
   *               canCheckCertificate:
   *                 type: boolean
   *                 description: RDP and VNC. The client asks about a host certificate no authority signed. Without it RDP refuses such a certificate unless it was trusted before, and VNC only refuses one that changed.
   *               canWait:
   *                 type: boolean
   *                 description: The client asks again after a 202. Without it the request is held for a while when the host is being woken.
   *     responses:
   *       200:
   *         description: The token, the id to look the session up by, and limits (copy, download, upload, drive) that say what the session may do. Or needsLogin, with the user name and domain to ask a password for.
   *       202:
   *         description: The host was sent a wake packet and is not up yet. Ask again in a few seconds.
   *       400:
   *         description: Invalid host id, or the protocol is off for this host.
   *       403:
   *         description: Remote Desktop is turned off.
   *       404:
   *         description: Host not found or no access.
   *       500:
   *         description: The tunnel or the token could not be set up.
   */
  router.post(
    "/connect-host/:hostId",
    ctx.rbac.require("sessions") as never,
    async (req: Request, res: Response) => {
      try {
        const userId = actorOr401(ctx, res);
        if (!userId) return;
        if (await refuseWhenOff(res)) return;

        const hostId = Number.parseInt(String(req.params.hostId), 10);
        if (!hostId) return res.status(400).json({ error: "Invalid host ID" });

        const body = (req.body ?? {}) as Body;
        const { settings, protocol, on } = await readProtocol(
          ctx,
          hostId,
          body.protocol,
        );
        const target = await resolveTarget(ctx, res, hostId, protocol);
        if (!target) return;
        if (!on) {
          throw new ConnectProblem(
            400,
            `${protocol.toUpperCase()} is not enabled for this host.`,
          );
        }

        const answer = await connectSavedHost(deps, {
          userId,
          hostId,
          protocol,
          settings,
          target,
          body,
        });
        if ("needsLogin" in answer) return res.json(answer);
        if ("waking" in answer) return res.status(202).json(answer);
        const { config, ...connection } = answer;
        res.json({
          ...connection,
          recorded: false,
          limits: sessionLimits(config),
        });
      } catch (error) {
        fail(res, error, "guac_host_token_error");
      }
    },
  );
}

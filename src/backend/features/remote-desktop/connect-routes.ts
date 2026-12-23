import crypto from "crypto";
import { DIAL_ADDRESS_SETTING } from "./engine/worker/remote.js";
import { normalizeKdcUrl } from "./engine/worker/rdp/kdc-url.js";
import {
  typedAddress,
  typedAddressAllowed,
} from "../../hosts/typed-address.js";
import type { Request, Response, Router } from "express";
import {
  isServerOwnedSetting,
  VIEW_ONLY_SETTING,
  type GuacamoleRecordingMetadata,
} from "./token-service.js";
import {
  recordingPolicy,
  REQUIRED_CODE,
  REQUIRED_MESSAGE,
  type RecordingPolicy,
} from "../session-recording/policy.js";
import { withRecordingSettings } from "./recording-settings.js";
import { withDriveSettings } from "./drive-settings.js";
import { resolveJumpTunnelEndpoint } from "./jump-tunnel-endpoint.js";
import {
  buildRdpSettings,
  rdpGraphics,
  resolveRdpDomain,
} from "./rdp-settings.js";
import { createMacosVncCompatibilityProxy } from "./macos-vnc-proxy.js";
import { openJumpTunnel, refusePeer } from "./jump-tunnel.js";
import { tunnelPeerCheck } from "./tunnel-peers.js";
import {
  DEFAULT_PORT,
  ENABLE_KEY,
  PORT_KEY,
  isRemoteProtocol,
  readHostSettings,
  readDisplayDefaults,
  REMOTE_PROTOCOLS,
  type RemoteProtocol,
} from "./host-settings.js";
import { rustdeskSettings, typedRustdesk } from "./rustdesk-settings.js";
import { withSessionChoices } from "./session-choices.js";
import {
  answerSettings,
  gatewayAnswers,
  gatewayIn,
  rememberCertificate,
  trustedCertificate,
  withGateway,
} from "./rd-gateway.js";
import {
  GATEWAY_DIAL_HOST,
  GATEWAY_DIAL_PORT,
} from "./engine/worker/rdp/gateway/settings.js";
import { currentSecurity, withoutRetired } from "./retired-options.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { wakeOnLan, type WakeStep } from "../wake-on-lan/waker.js";
import { builtinSessionId } from "./engine/index.js";

import {
  guacdOverridesFor,
  hostUsesGuacd,
  resolveTarget,
  type RouteDeps,
} from "./route-helpers.js";
import { actorOr401 } from "../shared/requests.js";

const isVnc = (protocol: RemoteProtocol) =>
  protocol === "vnc" || protocol === "ard";

/** Tells an external guacd to record a session, and what to save it as. */
function recordOnGuacd(
  dir: string,
  subject: Pick<
    GuacamoleRecordingMetadata,
    "hostId" | "target" | "userId" | "protocol"
  >,
  policy: RecordingPolicy,
  guacConfig: Record<string, unknown>,
): {
  recording: GuacamoleRecordingMetadata;
  settings: Record<string, unknown>;
} {
  const name = `${crypto.randomUUID()}.guac`;
  const guacdPath = process.env.GUACD_RECORDING_PATH || dir;
  return {
    recording: {
      ...subject,
      required: policy.required,
      path: name,
      guacdPath,
      startedAt: new Date().toISOString(),
    },
    settings: withRecordingSettings(guacConfig, guacdPath, name, policy),
  };
}

/** guacd reads these settings as given; the editor stores "auto" for its default. */
function cleanGuacConfig(
  raw: Record<string, unknown>,
  protocol: RemoteProtocol,
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(withoutRetired(raw, protocol))) {
    if (value !== "auto") config[key] = value;
  }
  // Includes guacd-hostname and guacd-port: a host's guacd address comes
  // from readGuacdHost, never from settings a host editor can write.
  for (const key of Object.keys(config)) {
    // Waking the host is the Wake-on-LAN feature's job now.
    if (isServerOwnedSetting(key) || key.startsWith("wol-")) delete config[key];
  }
  if (config.dpi != null) {
    const dpi = parseInt(String(config.dpi), 10);
    config.dpi = Number.isFinite(dpi) && dpi > 0 ? dpi : undefined;
  }
  if (isVnc(protocol)) {
    // The browser always sends its own size, so a size picked for the host
    // has to say that it is one.
    const width = parseInt(String(config.width), 10);
    const height = parseInt(String(config.height), 10);
    if (width > 0 && height > 0) config["fixed-size"] = `${width}x${height}`;
  }
  return config;
}

/** Other addresses a session dials, which get the same check as the host. */
function otherHosts(options: Record<string, unknown>): string[] {
  const kdc = normalizeKdcUrl(String(options["kdc-url"] ?? ""));
  return [
    String(options["sftp-hostname"] ?? ""),
    kdc ? new URL(kdc).hostname : "",
  ].filter(Boolean);
}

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

/** How long a client that can't ask again is kept waiting. */
const HOLD_MS = 45_000;

/**
 * Wakes the host when it asks for it. Still waking means the client should
 * ask again in a moment; one that can't is held here for a while instead.
 */
async function wakeFirst(
  hostId: number,
  options: { port: number; checkable: boolean; canWait: boolean },
): Promise<WakeStep> {
  const until = Date.now() + HOLD_MS;
  for (;;) {
    const step = await wakeOnLan()?.beforeConnect(hostId, options);
    if (!step?.waking) return step ?? { waking: false };
    if (options.canWait) return step;
    if (Date.now() >= until) return { waking: false };
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
}

/** Opening a session: the two ways a client asks for a connection. */
export function registerConnectRoutes(
  router: Router,
  deps: RouteDeps,
  refuseWhenOff: (res: Response) => Promise<boolean>,
): void {
  const { ctx, log, tokens, sessions } = deps;

  /**
   * @openapi
   * /plugin-api/remote-desktop/token:
   *   post:
   *     summary: Mint a connection token for an address
   *     description: Creates an encrypted guacamole-lite token for connection details the caller supplies, used by Quick Connect. No saved host is involved.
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
        const {
          type,
          hostname,
          port,
          username,
          password,
          domain,
          credentialId,
          viewOnly,
          gatewayCertificate,
          gatewayConsent,
          canAnswerGateway,
          ...raw
        } = (req.body ?? {}) as Record<string, unknown>;
        if (!type || !hostname) {
          return res
            .status(400)
            .json({ error: "Missing required fields: type and hostname" });
        }
        if (!isRemoteProtocol(type)) {
          return res.status(400).json({
            error:
              "Invalid connection type. Must be rdp, vnc, ard, telnet or rustdesk",
          });
        }
        let options: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(withoutRetired(raw, type))) {
          // A quick connect names a host, never where guacd is or what paths
          // it writes to: those would let any user aim guacd anywhere.
          if (isServerOwnedSetting(key)) continue;
          if (value !== "auto") options[key] = value;
        }
        if (typeof options.security === "string") {
          options.security = currentSecurity(options.security);
        }
        const host = String(hostname);
        const rustdesk =
          type === "rustdesk"
            ? await typedRustdesk(
                host.trim(),
                Number(port) || DEFAULT_PORT.rustdesk,
                raw,
              )
            : null;
        const gateway = type === "rdp" ? gatewayIn(options) : null;
        options = withGateway(options, gateway);
        // Behind a gateway only the gateway is dialed, and it looks the host
        // up itself. The name may not even exist here.
        const address = rustdesk
          ? host
          : await typedAddress(gateway ? gateway.host : host);
        let otherHostsAllowed = true;
        for (const other of otherHosts(options)) {
          otherHostsAllowed &&= await typedAddressAllowed(other);
        }
        if (
          !address ||
          !otherHostsAllowed ||
          (type === "rustdesk" && !rustdesk)
        ) {
          return res
            .status(400)
            .json({ error: "Quick Connect cannot reach this address" });
        }
        if (gateway) {
          Object.assign(
            options,
            answerSettings(
              gatewayAnswers({
                gatewayCertificate,
                gatewayConsent,
                canAnswerGateway,
              }),
            ),
            { [GATEWAY_DIAL_HOST]: address },
          );
        } else {
          options[DIAL_ADDRESS_SETTING] = address;
        }
        let user = username ? String(username) : "";
        let pass = password ? String(password) : "";
        // A saved credential is opened here, so its secret never passes
        // through the browser. Only the caller's own or shared ones.
        if (credentialId !== undefined && credentialId !== null) {
          const id = Number(credentialId);
          const login = Number.isSafeInteger(id)
            ? await ctx.credentials.resolveLogin(id)
            : null;
          if (!login) {
            return res.status(404).json({ error: "Credential not found" });
          }
          user = login.username || user;
          pass = login.password;
        }
        const targetPort = Number(port) || DEFAULT_PORT[type];
        const userId = actorOr401(ctx, res);
        if (!userId) return;
        if (type === "rdp") {
          for (const [key, value] of Object.entries(
            await readDisplayDefaults(ctx, userId),
          )) {
            if (isServerOwnedSetting(key)) continue;
            if (options[key] === undefined) options[key] = value;
          }
        }

        // View only is only ever added: a link or a plugin can ask for it,
        // the user's own default can set it, nothing here turns it off.
        delete options[VIEW_ONLY_SETTING];
        if (
          viewOnly === true ||
          (await ctx.settings.getUser<boolean>(
            userId,
            "quickConnectViewOnly",
          )) === true
        ) {
          options[VIEW_ONLY_SETTING] = "true";
        }

        // The built-in engine sorts out its own recordings.
        let recording: GuacamoleRecordingMetadata | undefined;
        let builtin = false;
        if (deps.engineMode() === "guacd" && type !== "rustdesk") {
          const policy = await recordingPolicy(
            null,
            options["recording-include-keys"],
          );
          // guacd is not set up to record VNC here, the built-in engine is.
          builtin = policy.on && isVnc(type);
          if (policy.on && !builtin) {
            const guacd = recordOnGuacd(
              deps.recordingsDir,
              {
                hostId: null,
                target: `${host}:${targetPort}`,
                userId,
                protocol: type,
              },
              policy,
              options,
            );
            recording = guacd.recording;
            Object.assign(options, guacd.settings);
          }
        }

        let token: string;
        const owner = { userId };
        if (rustdesk) {
          const viewOnly = options[VIEW_ONLY_SETTING];
          token = tokens.createRustdeskToken(
            {
              ...(await rustdeskSettings(
                ctx,
                rustdesk.target,
                pass,
                raw,
                options,
              )),
              ...rustdesk.guard,
              ...(viewOnly ? { [VIEW_ONLY_SETTING]: viewOnly } : {}),
            },
            undefined,
            owner,
          );
        } else if (type === "rdp") {
          token = tokens.createRdpToken(
            host,
            user,
            pass,
            {
              port: targetPort,
              domain: domain ? String(domain) : undefined,
              ...options,
              ...rdpGraphics(raw, options),
            },
            recording,
            undefined,
            owner,
          );
        } else if (type === "vnc") {
          token = tokens.createVncToken(
            host,
            user || undefined,
            pass,
            { port: targetPort, ...options, builtin },
            undefined,
            undefined,
            owner,
          );
        } else if (type === "ard") {
          token = tokens.createArdToken(
            host,
            user || undefined,
            pass,
            { port: targetPort, ...options, builtin },
            undefined,
            undefined,
            owner,
          );
        } else {
          token = tokens.createTelnetToken(
            host,
            user,
            pass,
            { port: targetPort, ...options },
            recording,
            undefined,
            owner,
          );
        }
        res.json({
          token,
          recorded: !!recording,
          limits: sessionLimits(options),
        });
      } catch (error) {
        log.error("Failed to generate a connection token", {
          operation: "guac_token_error",
          error: getErrorMessage(error),
        });
        res.status(500).json({ error: "Failed to generate connection token" });
      }
    },
  );

  /**
   * @openapi
   * /plugin-api/remote-desktop/connect-host/{hostId}:
   *   post:
   *     summary: Mint a connection token for a saved host
   *     description: Resolves the host's RDP, VNC, ARD, Telnet or RustDesk login for the caller (a shared recipient gets only what was shared with them), opens a jump tunnel when the host has jump hosts, and returns an encrypted guacamole-lite token.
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
   *               canWait:
   *                 type: boolean
   *                 description: The client asks again after a 202. Without it the request is held for a while when the host is being woken.
   *     responses:
   *       200:
   *         description: The token, the id to look the session up by, and limits (copy, download, upload, drive) that say what the session may do.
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

        const body = (req.body ?? {}) as Record<string, unknown>;
        const settings = await readHostSettings(ctx, hostId);
        const requested = body.protocol;
        const protocol: RemoteProtocol | undefined = isRemoteProtocol(requested)
          ? requested
          : REMOTE_PROTOCOLS.find(
              (candidate) => settings[ENABLE_KEY[candidate]],
            );
        if (!protocol) {
          return res
            .status(400)
            .json({ error: "Remote Desktop is not enabled for this host." });
        }

        const target = await resolveTarget(ctx, res, hostId, protocol);
        if (!target) return;
        if (!settings[ENABLE_KEY[protocol]]) {
          return res.status(400).json({
            error: `${protocol.toUpperCase()} is not enabled for this host.`,
          });
        }

        // The display settings sit under whatever the host's guacd settings say.
        let guacConfig = cleanGuacConfig(
          {
            ...(protocol === "rdp"
              ? await readDisplayDefaults(ctx, userId, hostId)
              : {}),
            ...settings.guacamoleConfig,
          },
          protocol,
        );
        guacConfig = withSessionChoices(guacConfig, protocol, body);
        const guacdOverrides = await guacdOverridesFor(
          ctx,
          hostId,
          settings.guacamoleConfig,
        );
        const gateway = protocol === "rdp" ? gatewayIn(guacConfig) : null;
        guacConfig = withGateway(guacConfig, gateway);
        if (gateway) {
          const answers = gatewayAnswers(body);
          Object.assign(
            guacConfig,
            answerSettings(
              answers,
              trustedCertificate(settings.rdpGatewayCertificate, gateway),
            ),
          );
          await rememberCertificate(ctx, hostId, gateway, answers.certificate);
        }

        const promptForLogin =
          protocol === "rdp" && target.auth.authType === "none";
        const isRustdesk = protocol === "rustdesk";
        const username = promptForLogin
          ? String(body.promptedUsername || "")
          : target.auth.username;
        // A RustDesk device says itself when it wants another password.
        const password =
          promptForLogin || (isRustdesk && body.promptedPassword)
            ? String(body.promptedPassword || "")
            : target.auth.password;
        const domain = resolveRdpDomain(
          target.auth.authType,
          body.promptedDomain,
          target.auth.fields.domain ?? "",
        );

        let hostname = target.host.ip;
        let port =
          (settings[PORT_KEY[protocol]] as number) || DEFAULT_PORT[protocol];
        const termixConnectId = crypto.randomUUID();
        const cleanups: Array<() => void> = [];
        // By ID the relay is dialed, never the device itself.
        const jumpHosts =
          isRustdesk && !settings.rustdeskDirect ? [] : target.host.jumpHosts;

        const wake = await wakeFirst(hostId, {
          port,
          // A relay or a gateway answers in place of the host.
          checkable: !(isRustdesk && !settings.rustdeskDirect) && !gateway,
          canWait: body.canWait === true,
        });
        if (wake.waking) return res.status(202).json({ waking: true });
        const policy = await recordingPolicy(
          hostId,
          guacConfig["recording-include-keys"],
        );
        // guacd is not set up to record VNC here, so a recorded one stays in
        // the built-in engine unless the host names its own guacd.
        const keepBuiltin =
          policy.on &&
          isVnc(protocol) &&
          !guacdOverrides.guacdHost &&
          !guacdOverrides.guacdPort;
        const viaGuacd =
          !isRustdesk &&
          !keepBuiltin &&
          hostUsesGuacd(deps.engineMode(), guacdOverrides);
        if (policy.on && viaGuacd && isVnc(protocol)) {
          if (policy.required) {
            return res
              .status(403)
              .json({ error: REQUIRED_MESSAGE, code: REQUIRED_CODE });
          }
          log.warn("A VNC session on the host's own guacd is not recorded", {
            operation: "guac_recording_not_possible",
            hostId,
          });
        }
        // The built-in engine speaks Apple's login itself; only guacd needs
        // the macOS banner proxy.
        const needsVncProxy = viaGuacd && isVnc(protocol) && !username;

        // The built-in engine dials from this process, so loopback is enough.
        const guacdHost = guacdOverrides.guacdHost || deps.guacd().host;
        const endpoint =
          jumpHosts.length > 0 || needsVncProxy
            ? viaGuacd
              ? resolveJumpTunnelEndpoint(guacdHost)
              : { bindHost: "127.0.0.1", advertisedHost: "127.0.0.1" }
            : null;

        try {
          const allowPeer = endpoint
            ? await tunnelPeerCheck(endpoint.bindHost, guacdHost)
            : null;
          if (jumpHosts.length > 0 && endpoint) {
            const tunnel = await openJumpTunnel(ctx, log, {
              jumpHosts,
              // The jump hosts lead to the gateway, which knows the host.
              targetHost: gateway?.host ?? hostname,
              targetPort: gateway?.port ?? port,
              bindHost: endpoint.bindHost,
              connectId: termixConnectId,
              allowPeer,
            });
            cleanups.push(tunnel.close);
            if (gateway && viaGuacd) {
              guacConfig["gateway-hostname"] = endpoint.advertisedHost;
              guacConfig["gateway-port"] = tunnel.port;
            } else if (gateway) {
              guacConfig[GATEWAY_DIAL_HOST] = endpoint.advertisedHost;
              guacConfig[GATEWAY_DIAL_PORT] = tunnel.port;
            } else {
              hostname = endpoint.advertisedHost;
              port = tunnel.port;
            }
          }

          if (needsVncProxy && endpoint) {
            const proxy = await createMacosVncCompatibilityProxy({
              targetHost: hostname,
              targetPort: port,
              bindHost: endpoint.bindHost,
              allowPeer,
              onRefused: (socket) => refusePeer(log, socket),
            });
            cleanups.push(proxy.close);
            hostname = endpoint.advertisedHost;
            port = proxy.port;
          }
        } catch (error) {
          for (const cleanup of cleanups) cleanup();
          log.error("Failed to reach the host through its jump hosts", {
            operation: "guac_ssh_tunnel_error",
            hostId,
            error: getErrorMessage(error),
          });
          return res
            .status(500)
            .json({ error: "Failed to establish SSH tunnel to remote host" });
        }
        sessions.park(termixConnectId, cleanups);

        // The built-in engine sorts out its own recordings.
        let recording: GuacamoleRecordingMetadata | undefined;
        if (policy.on && viaGuacd && !isVnc(protocol)) {
          const guacd = recordOnGuacd(
            deps.recordingsDir,
            {
              hostId,
              target: target.host.name || target.host.ip,
              userId,
              protocol,
            },
            policy,
            guacConfig,
          );
          recording = guacd.recording;
          guacConfig = guacd.settings;
        }

        const termixMeta = {
          termixConnectId,
          hostId,
          hostName: target.host.name || target.host.ip,
          ownerUserId: userId,
          protocol,
          tabInstanceId:
            typeof body.tabInstanceId === "string" ? body.tabInstanceId : null,
        };

        let token: string;
        if (protocol === "rdp") {
          token = tokens.createRdpToken(
            hostname,
            username,
            password,
            buildRdpSettings({
              port,
              domain,
              security: currentSecurity(settings.rdpSecurity) || undefined,
              ignoreCert: settings.rdpIgnoreCert,
              guacConfig: {
                ...withDriveSettings(guacConfig, userId),
                ...rdpGraphics(body, guacConfig),
              },
              guacdOverrides,
            }),
            recording,
            termixMeta,
          );
        } else if (protocol === "vnc") {
          token = tokens.createVncToken(
            hostname,
            username || undefined,
            password,
            { port, ...guacConfig, ...guacdOverrides, builtin: keepBuiltin },
            undefined,
            termixMeta,
          );
        } else if (protocol === "ard") {
          token = tokens.createArdToken(
            hostname,
            username || undefined,
            password,
            { port, ...guacConfig, ...guacdOverrides, builtin: keepBuiltin },
            undefined,
            termixMeta,
          );
        } else if (isRustdesk) {
          token = tokens.createRustdeskToken(
            await rustdeskSettings(
              ctx,
              { ...settings, hostname, port },
              password,
              body,
              guacConfig,
            ),
            termixMeta,
          );
        } else {
          token = tokens.createTelnetToken(
            hostname,
            username,
            password,
            { port, ...guacConfig, ...guacdOverrides },
            recording,
            termixMeta,
          );
        }

        await ctx.audit.record({
          action: `${protocol}_connect`,
          resourceType: "host",
          resourceId: String(hostId),
          resourceName:
            isRustdesk && !settings.rustdeskDirect
              ? settings.rustdeskId
              : `${hostname}:${port}`,
          success: true,
        });

        res.json({
          token,
          termixConnectId,
          guacamoleConnectionId: viaGuacd
            ? null
            : builtinSessionId(termixConnectId),
          recorded: !!recording,
          limits: sessionLimits(guacConfig),
          ...(wake.problem ? { wakeProblem: wake.problem } : {}),
        });
      } catch (error) {
        log.error("Failed to generate a connection token for a host", {
          operation: "guac_host_token_error",
          error: getErrorMessage(error),
        });
        res.status(500).json({ error: "Failed to generate connection token" });
      }
    },
  );
}

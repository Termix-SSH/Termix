import crypto from "crypto";
import { DIAL_ADDRESS_SETTING } from "./engine/worker/remote.js";
import {
  typedAddress,
  typedAddressAllowed,
} from "../../hosts/typed-address.js";
import { launchNativeRdp } from "./native-rdp.js";
import net from "net";
import type { Request, Response, Router } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import {
  isServerOwnedSetting,
  VIEW_ONLY_SETTING,
  type GuacamoleRecordingMetadata,
  type GuacamoleTokenService,
} from "./token-service.js";
import type { GuacdOptions } from "./guacd-config.js";
import type { RemoteSessions } from "./sessions.js";
import {
  recordingPolicy,
  REQUIRED_CODE,
  REQUIRED_MESSAGE,
  type RecordingPolicy,
} from "../session-recording/policy.js";
import { withRecordingSettings } from "./recording-settings.js";
import { withDriveSettings } from "./drive-settings.js";
import { resolveJumpTunnelEndpoint } from "./jump-tunnel-endpoint.js";
import { buildRdpSettings, resolveRdpDomain } from "./rdp-settings.js";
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
import { registerMoonlightRoutes } from "./moonlight/routes.js";
import { withSessionChoices } from "./session-choices.js";
import { errorMessage, type RemoteDesktopLogger } from "./log.js";
import { wakeOnLan, type WakeStep } from "../wake-on-lan/waker.js";
import {
  builtinSessionId,
  type BuiltinEngine,
  type EngineMode,
} from "./engine/index.js";
import {
  ADMIN_PERMISSION,
  normalizeGuacdAddress,
  readGuacdHost,
  writeGuacdHost,
} from "./guacd-host.js";

interface RouteDeps {
  ctx: PluginContext;
  log: RemoteDesktopLogger;
  tokens: GuacamoleTokenService;
  sessions: RemoteSessions;
  guacd: () => GuacdOptions;
  /** Whether an admin pointed Termix at a guacd (setting or GUACD_* env). */
  guacdConfigured?: () => boolean;
  enabled: () => Promise<boolean>;
  /** Where Termix reads what an external guacd records. */
  recordingsDir: string;
  engineMode: () => EngineMode;
  /** Starts and stops recording a running built-in engine session. */
  recordingControl?: Pick<BuiltinEngine, "recordingState" | "setRecording">;
}

/** Whether a host's sessions run on guacd rather than the built-in engine. */
function hostUsesGuacd(
  mode: EngineMode,
  overrides: { guacdHost?: string; guacdPort?: number },
): boolean {
  return mode === "guacd" || !!overrides.guacdHost || !!overrides.guacdPort;
}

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

function actor(ctx: PluginContext, res: Response): string | null {
  const userId = ctx.currentActor();
  if (!userId) res.status(401).json({ error: "Authentication required" });
  return userId ?? null;
}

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

/** guacd reads these settings as given; the editor stores "auto" for its default. */
function cleanGuacConfig(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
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
  return config;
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

/**
 * The 403 body for a connect policy refusal (Termix 26.11.1+), so the client
 * can offer the access request tab. Null for any other error.
 */
function accessRefusal(error: unknown): Record<string, unknown> | null {
  const failure = error as {
    code?: unknown;
    message?: unknown;
    toJSON?: () => Record<string, unknown>;
  } | null;
  if (
    failure?.code !== "access-required" &&
    failure?.code !== "access-denied"
  ) {
    return null;
  }
  if (typeof failure.toJSON === "function") return failure.toJSON();
  return { error: String(failure.message ?? ""), code: failure.code };
}

async function resolveTarget(
  ctx: PluginContext,
  res: Response,
  hostId: number,
  protocol: RemoteProtocol | "moonlight",
) {
  try {
    const target = await ctx.credentials.resolveHostProtocol(hostId, protocol);
    if (!target) res.status(404).json({ error: "Host not found" });
    return target;
  } catch (error) {
    const refusal = accessRefusal(error);
    if (!refusal) throw error;
    res.status(403).json(refusal);
    return null;
  }
}

/** A host's admin-set guacd address, as token settings. */
async function guacdOverridesFor(
  ctx: PluginContext,
  hostId: number,
  guacamoleConfig: Record<string, unknown>,
): Promise<{ guacdHost?: string; guacdPort?: number }> {
  const address = await readGuacdHost(ctx, hostId, guacamoleConfig);
  return {
    ...(address?.hostname ? { guacdHost: address.hostname } : {}),
    ...(address?.port ? { guacdPort: address.port } : {}),
  };
}

export function registerRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, log, tokens, sessions } = deps;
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
    const userId = actor(ctx, res);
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
      const userId = actor(ctx, res);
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
      const userId = actor(ctx, res);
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
    const userId = actor(ctx, res);
    if (!userId) return;
    const session = sessions.byConnect(String(req.params.connectId));
    res.json({
      guacamoleConnectionId:
        session?.ownerUserId === userId ? session.guacamoleConnectionId : null,
    });
  });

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
   *     responses:
   *       200:
   *         description: The encrypted token.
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
        const options: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw)) {
          // A quick connect names a host, never where guacd is or what paths
          // it writes to: those would let any user aim guacd anywhere.
          if (isServerOwnedSetting(key)) continue;
          if (value !== "auto") options[key] = value;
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
        const address = rustdesk ? host : await typedAddress(host);
        let otherHostsAllowed = true;
        // guacd dials these itself, so they get the same check.
        for (const key of ["gateway-hostname", "sftp-hostname"]) {
          const other = options[key];
          if (other !== undefined && other !== "") {
            otherHostsAllowed &&= await typedAddressAllowed(String(other));
          }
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
        options[DIAL_ADDRESS_SETTING] = address;
        let user = username ? String(username) : "";
        let pass = password ? String(password) : "";
        // A saved credential is opened here, so its secret never passes
        // through the browser. Only the caller's own or shared ones.
        if (credentialId !== undefined && credentialId !== null) {
          const id = Number(credentialId);
          const resolveLogin = (
            ctx.credentials as {
              resolveLogin?: (
                id: number,
              ) => Promise<{ username: string; password: string } | null>;
            }
          ).resolveLogin;
          if (typeof resolveLogin !== "function") {
            return res
              .status(400)
              .json({ error: "Update Termix to use a saved credential here" });
          }
          const login = Number.isSafeInteger(id)
            ? await resolveLogin.call(ctx.credentials, id)
            : null;
          if (!login) {
            return res.status(404).json({ error: "Credential not found" });
          }
          user = login.username || user;
          pass = login.password;
        }
        const targetPort = Number(port) || DEFAULT_PORT[type];
        const userId = actor(ctx, res);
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
        res.json({ token, recorded: !!recording });
      } catch (error) {
        log.error("Failed to generate a connection token", {
          operation: "guac_token_error",
          error: errorMessage(error),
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
   *               canWait:
   *                 type: boolean
   *                 description: The client asks again after a 202. Without it the request is held for a while when the host is being woken.
   *     responses:
   *       200:
   *         description: The token and the id to look the session up by.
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
        const userId = actor(ctx, res);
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
        let guacConfig = cleanGuacConfig({
          ...(protocol === "rdp"
            ? await readDisplayDefaults(ctx, userId, hostId)
            : {}),
          ...settings.guacamoleConfig,
        });
        guacConfig = withSessionChoices(guacConfig, protocol, body);
        let guacdOverrides = await guacdOverridesFor(
          ctx,
          hostId,
          settings.guacamoleConfig,
        );
        const viaGateway =
          protocol === "rdp" && !!guacConfig["gateway-hostname"];
        // The built-in engine has no RD Gateway yet, so a gateway host uses
        // a configured guacd instead.
        if (
          viaGateway &&
          !hostUsesGuacd(deps.engineMode(), guacdOverrides) &&
          deps.guacdConfigured?.()
        ) {
          const { host, port } = deps.guacd();
          guacdOverrides = { guacdHost: host, guacdPort: port };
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
          checkable: !(isRustdesk && !settings.rustdeskDirect) && !viaGateway,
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
              targetHost: hostname,
              targetPort: port,
              bindHost: endpoint.bindHost,
              connectId: termixConnectId,
              allowPeer,
            });
            cleanups.push(tunnel.close);
            hostname = endpoint.advertisedHost;
            port = tunnel.port;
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
            error: errorMessage(error),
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
              security: settings.rdpSecurity || undefined,
              ignoreCert: settings.rdpIgnoreCert,
              guacConfig: withDriveSettings(guacConfig, userId),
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
          ...(wake.problem ? { wakeProblem: wake.problem } : {}),
        });
      } catch (error) {
        log.error("Failed to generate a connection token for a host", {
          operation: "guac_host_token_error",
          error: errorMessage(error),
        });
        res.status(500).json({ error: "Failed to generate connection token" });
      }
    },
  );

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
      const userId = actor(ctx, res);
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
        error: errorMessage(error),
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
      const userId = actor(ctx, res);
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
        error: errorMessage(error),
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
        const userId = actor(ctx, res);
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
        error: errorMessage(error),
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
   *     description: Opens the operating system's own RDP client (mstsc) for an address. The password is never passed; the client asks for it. Windows desktop app only.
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
   *     responses:
   *       200:
   *         description: Whether the client opened.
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
      await ctx.capabilities.require("desktop:local");
      const result = await launchNativeRdp(
        {
          host: body.host,
          port: Number(body.port) || DEFAULT_PORT.rdp,
          username:
            typeof body.username === "string" ? body.username : undefined,
          domain: typeof body.domain === "string" ? body.domain : undefined,
        },
        {
          dataDir: async () => ctx.files.dataDir(),
          open: (filePath) => ctx.desktop.local.fs.open(filePath),
        },
      );
      res.json(result);
    } catch (error) {
      res.json({ success: false, error: errorMessage(error) });
    }
  });
}

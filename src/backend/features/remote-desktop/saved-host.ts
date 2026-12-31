import crypto from "node:crypto";
import type { PluginProtocolTarget } from "../../plugins/sdk/backend.js";
import { getErrorMessage } from "../../utils/error-message.js";
import { allowedAddress, targetRule } from "../tunnels/target-guard.js";
import type { FeatureContext } from "../types.js";
import { wakeOnLan, type WakeStep } from "../wake-on-lan/waker.js";
import { ConnectProblem } from "./connect-problem.js";
import { builtinSessionId } from "./engine/index.js";
import {
  GATEWAY_DIAL_HOST,
  GATEWAY_DIAL_PORT,
} from "./engine/worker/rdp/gateway/settings.js";
import {
  DEFAULT_PORT,
  ENABLE_KEY,
  isRemoteProtocol,
  overDefaults,
  PORT_KEY,
  readDisplayDefaults,
  readHostSettings,
  REMOTE_PROTOCOLS,
} from "./host-settings.js";
import { hostTrust } from "./host-trust.js";
import { DIAL_ADDRESS_SETTING } from "./engine/worker/remote.js";
import { LOOPBACK, openJumpTunnel } from "./jump-tunnel.js";
import { sessionLogin } from "./login-choice.js";
import {
  answerSettings,
  gatewayAnswers,
  gatewayIn,
  rememberCertificate,
  trustedCertificate,
  withGateway,
  type GatewayAddress,
} from "./rd-gateway.js";
import {
  buildRdpSettings,
  rdpGraphics,
  rdpMicrophone,
} from "./rdp-settings.js";
import {
  currentSecurity,
  withoutRetired,
  type RemoteProtocol,
} from "./retired-options.js";
import type { RouteDeps } from "./route-helpers.js";
import { rustdeskSettings } from "./rustdesk-settings.js";
import { withSessionChoices } from "./session-choices.js";
import { isServerOwnedSetting, type TermixGuacMeta } from "./token-service.js";

type Config = Record<string, unknown>;

interface SavedHost {
  userId: string;
  hostId: number;
  protocol: RemoteProtocol;
  settings: Awaited<ReturnType<typeof readHostSettings>>;
  target: PluginProtocolTarget;
  /** The connect request. */
  body: Config;
}

/** The host's settings and the protocol to open: the one asked for, or its first. */
export async function readProtocol(
  ctx: FeatureContext,
  hostId: number,
  requested: unknown,
) {
  const settings = await readHostSettings(ctx, hostId);
  const protocol = isRemoteProtocol(requested)
    ? requested
    : REMOTE_PROTOCOLS.find((candidate) => settings[ENABLE_KEY[candidate]]);
  if (!protocol) {
    throw new ConnectProblem(
      400,
      "Remote Desktop is not enabled for this host.",
    );
  }
  return { settings, protocol, on: !!settings[ENABLE_KEY[protocol]] };
}

const isVnc = (protocol: RemoteProtocol) =>
  protocol === "vnc" || protocol === "ard";

/** The host's display settings. The editor stores "auto" for a default. */
function cleanGuacConfig(
  raw: Record<string, unknown>,
  protocol: RemoteProtocol,
): Record<string, unknown> {
  const config: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(withoutRetired(raw, protocol))) {
    if (value !== "auto") config[key] = value;
  }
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

/** The settings this session runs with, and the gateway it goes through. */
async function displayConfig(ctx: FeatureContext, host: SavedHost) {
  const { hostId, protocol, settings, body } = host;
  // The display settings sit under whatever the host's own say.
  const own =
    protocol === "rdp"
      ? overDefaults(
          await readDisplayDefaults(ctx, host.userId, hostId),
          settings.guacamoleConfig,
        )
      : settings.guacamoleConfig;
  const chosen = withSessionChoices(
    cleanGuacConfig(own, protocol),
    protocol,
    body,
  );
  const gateway = protocol === "rdp" ? gatewayIn(chosen) : null;
  const config = withGateway(chosen, gateway);
  if (!gateway) return { config, gateway };
  const answers = gatewayAnswers(body);
  await rememberCertificate(ctx, hostId, gateway, answers.certificate);
  const trusted = trustedCertificate(settings.rdpGatewayCertificate, gateway);
  return {
    config: { ...config, ...answerSettings(answers, trusted) },
    gateway,
  };
}

interface Route {
  hostname: string;
  port: number;
  /** Where the gateway answers, when jump hosts lead to it. */
  gatewayDial: Config;
}

/** Telnet sends what the user types, so only an admin opens the server itself. */
async function telnetAddress(userId: string, hostname: string) {
  const bare = hostname.trim().replace(/^\[|\]$/g, "");
  const address = await allowedAddress(bare, await targetRule(userId));
  if (address) return { [DIAL_ADDRESS_SETTING]: address };
  throw new ConnectProblem(
    400,
    address === null
      ? "Only an admin can open Telnet to the Termix server itself."
      : "The host's address could not be found.",
  );
}

/** Opens the host's jump hosts, which are parked until the display opens. */
async function throughJumpHosts(
  { ctx, log, sessions }: RouteDeps,
  hostId: number,
  connectId: string,
  jumpHosts: Array<{ hostId: number }>,
  direct: Route,
  gateway: GatewayAddress | null,
): Promise<Route> {
  if (jumpHosts.length === 0) return direct;
  // The jump hosts lead to the gateway, which knows the host.
  const targetHost = gateway?.host ?? direct.hostname;
  try {
    const tunnel = await openJumpTunnel(ctx, log, {
      jumpHosts,
      savedHost: { hostId, ip: targetHost },
      targetHost,
      targetPort: gateway?.port ?? direct.port,
      connectId,
    });
    sessions.park(connectId, [tunnel.close]);
    return gateway
      ? {
          ...direct,
          gatewayDial: {
            [GATEWAY_DIAL_HOST]: LOOPBACK,
            [GATEWAY_DIAL_PORT]: tunnel.port,
          },
        }
      : { ...direct, hostname: LOOPBACK, port: tunnel.port };
  } catch (error) {
    const reason = getErrorMessage(error);
    log.error("Failed to reach the host through its jump hosts", {
      operation: "guac_ssh_tunnel_error",
      hostId,
      error: reason,
    });
    throw new ConnectProblem(500, `A jump host did not connect. ${reason}`);
  }
}

type Login = Exclude<ReturnType<typeof sessionLogin>, { ask: unknown }>;

/** What the engine needs to check the host's own certificate. */
async function certificateChecks(
  ctx: FeatureContext,
  { protocol, settings, hostId, target, body }: SavedHost,
): Promise<Config> {
  const host = { id: hostId, name: target.host.ip };
  if (protocol === "rdp" && !settings.rdpIgnoreCert) {
    const trusted = settings.rdpCertificates;
    return hostTrust(ctx, { ...host, protocol: "rdp" }, trusted, body);
  }
  if (isVnc(protocol)) {
    const trusted = settings.vncCertificates;
    return hostTrust(ctx, { ...host, protocol: "vnc" }, trusted, body);
  }
  return {};
}

async function mintToken(
  { ctx, tokens }: RouteDeps,
  host: SavedHost,
  login: Login,
  route: Route,
  config: Config,
  meta: TermixGuacMeta,
): Promise<string> {
  const { protocol, settings, body } = host;
  const { hostname, port } = route;
  if (protocol === "rustdesk") {
    return tokens.createRustdeskToken(
      await rustdeskSettings(
        ctx,
        { ...settings, hostname, port },
        login.password,
        body,
        config,
      ),
      meta,
    );
  }
  const options =
    protocol === "rdp"
      ? buildRdpSettings({
          port,
          domain: login.domain,
          security: currentSecurity(settings.rdpSecurity) || undefined,
          ignoreCert: settings.rdpIgnoreCert,
          guacConfig: {
            ...config,
            ...route.gatewayDial,
            ...rdpGraphics(body, config),
            ...rdpMicrophone(body, config),
            ...(await certificateChecks(ctx, host)),
          },
        })
      : { port, ...config, ...(await certificateChecks(ctx, host)) };
  return tokens.createLoginToken(
    protocol,
    { hostname, username: login.username, password: login.password },
    options,
    meta,
  );
}

/** Opens the way to a saved host and makes the token its display needs. */
export async function connectSavedHost(deps: RouteDeps, host: SavedHost) {
  const { ctx, sessions } = deps;
  const { hostId, protocol, settings, target, body } = host;
  const { config, gateway } = await displayConfig(ctx, host);

  const login = sessionLogin(protocol, target.auth, body);
  if ("ask" in login) return { needsLogin: login.ask };

  const direct: Route = {
    hostname: target.host.ip,
    port: (settings[PORT_KEY[protocol]] as number) || DEFAULT_PORT[protocol],
    gatewayDial: {},
  };
  // By ID the relay is dialed, never the device itself.
  const byId = protocol === "rustdesk" && !settings.rustdeskDirect;
  const wake = await wakeFirst(hostId, {
    port: direct.port,
    // A relay or a gateway answers in place of the host.
    checkable: !byId && !gateway,
    canWait: body.canWait === true,
  });
  if (wake.waking) return { waking: true };

  const checked =
    protocol === "telnet" && target.host.jumpHosts.length === 0
      ? await telnetAddress(host.userId, direct.hostname)
      : {};

  const termixConnectId = crypto.randomUUID();
  const route = await throughJumpHosts(
    deps,
    hostId,
    termixConnectId,
    byId ? [] : target.host.jumpHosts,
    direct,
    gateway,
  );
  try {
    const token = await mintToken(
      deps,
      host,
      login,
      route,
      { ...config, ...checked },
      {
        termixConnectId,
        hostId,
        hostName: target.host.name || target.host.ip,
        ownerUserId: host.userId,
        protocol,
        tabInstanceId:
          typeof body.tabInstanceId === "string" ? body.tabInstanceId : null,
      },
    );
    await ctx.audit.record({
      action: `${protocol}_connect`,
      resourceType: "host",
      resourceId: String(hostId),
      resourceName: byId
        ? settings.rustdeskId
        : `${direct.hostname}:${direct.port}`,
      success: true,
    });
    return {
      token,
      termixConnectId,
      guacamoleConnectionId: builtinSessionId(termixConnectId),
      config,
      ...(wake.problem ? { wakeProblem: wake.problem } : {}),
    };
  } catch (error) {
    sessions.abandon(termixConnectId);
    throw error;
  }
}

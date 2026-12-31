import {
  typedAddress,
  typedAddressAllowed,
} from "../../hosts/typed-address.js";
import type { FeatureContext } from "../types.js";
import { ConnectProblem } from "./connect-problem.js";
import { normalizeKdcUrl } from "./engine/worker/rdp/kdc-url.js";
import { GATEWAY_DIAL_HOST } from "./engine/worker/rdp/gateway/settings.js";
import { DIAL_ADDRESS_SETTING } from "./engine/worker/remote.js";
import {
  DEFAULT_PORT,
  isRemoteProtocol,
  overDefaults,
  readDisplayDefaults,
} from "./host-settings.js";
import {
  answerSettings,
  gatewayAnswers,
  gatewayIn,
  withGateway,
} from "./rd-gateway.js";
import { rdpGraphics, rdpMicrophone } from "./rdp-settings.js";
import {
  currentSecurity,
  withoutRetired,
  type RemoteProtocol,
} from "./retired-options.js";
import type { RouteDeps } from "./route-helpers.js";
import { rustdeskSettings, typedRustdesk } from "./rustdesk-settings.js";
import { isServerOwnedSetting, VIEW_ONLY_SETTING } from "./token-service.js";

type Config = Record<string, unknown>;

/** Fields of the request that are not display settings. */
const NOT_SETTINGS = new Set([
  "type",
  "hostname",
  "port",
  "username",
  "password",
  "domain",
  "credentialId",
  "viewOnly",
  "gatewayCertificate",
  "gatewayConsent",
  "canAnswerGateway",
  // View only is only ever added, see asksViewOnly.
  VIEW_ONLY_SETTING,
]);

function typedOptions(body: Config, protocol: RemoteProtocol): Config {
  const options: Config = {};
  for (const [key, value] of Object.entries(withoutRetired(body, protocol))) {
    // A quick connect names a host, never paths on this server.
    if (NOT_SETTINGS.has(key) || isServerOwnedSetting(key)) continue;
    if (value !== "auto") options[key] = value;
  }
  if (typeof options.security === "string") {
    options.security = currentSecurity(options.security);
  }
  return options;
}

const unreachable = () =>
  new ConnectProblem(400, "Quick Connect cannot reach this address");

/** The settings with the address this server checked, which gets dialed. */
async function checkedRoute(
  host: string,
  protocol: RemoteProtocol,
  body: Config,
  options: Config,
): Promise<Config> {
  const gateway = protocol === "rdp" ? gatewayIn(options) : null;
  // Behind a gateway only the gateway is dialed, and it looks the host up
  // itself. The name may not even exist here.
  const address = await typedAddress(gateway ? gateway.host : host);
  if (!address) throw unreachable();
  const kdc = normalizeKdcUrl(String(options["kdc-url"] ?? ""));
  if (kdc && !(await typedAddressAllowed(new URL(kdc).hostname))) {
    throw unreachable();
  }
  const routed = withGateway(options, gateway);
  return gateway
    ? {
        ...routed,
        ...answerSettings(gatewayAnswers(body)),
        [GATEWAY_DIAL_HOST]: address,
      }
    : { ...routed, [DIAL_ADDRESS_SETTING]: address };
}

/**
 * The login to use. A saved credential is opened here, so its secret never
 * passes through the browser. Only the caller's own or shared ones.
 */
async function typedLogin(ctx: FeatureContext, body: Config) {
  const username = body.username ? String(body.username) : "";
  const { credentialId } = body;
  if (credentialId === undefined || credentialId === null) {
    return { username, password: body.password ? String(body.password) : "" };
  }
  const id = Number(credentialId);
  const login = Number.isSafeInteger(id)
    ? await ctx.credentials.resolveLogin(id)
    : null;
  if (!login) throw new ConnectProblem(404, "Credential not found");
  return { username: login.username || username, password: login.password };
}

/**
 * A link or a plugin can ask for view only and the user's own default can
 * set it. Nothing here turns it off.
 */
async function asksViewOnly(
  ctx: FeatureContext,
  userId: string,
  body: Config,
): Promise<Config> {
  const on =
    body.viewOnly === true ||
    (await ctx.settings.getUser<boolean>(userId, "quickConnectViewOnly")) ===
      true;
  return on ? { [VIEW_ONLY_SETTING]: "true" } : {};
}

/** A token for connection details someone typed, with no saved host. */
export async function quickConnect(
  { ctx, tokens }: Pick<RouteDeps, "ctx" | "tokens">,
  userId: string,
  body: Config,
): Promise<{ token: string; config: Config }> {
  const { type } = body;
  if (!type || !body.hostname) {
    throw new ConnectProblem(400, "Missing required fields: type and hostname");
  }
  if (!isRemoteProtocol(type)) {
    throw new ConnectProblem(
      400,
      "Invalid connection type. Must be rdp, vnc, ard, telnet or rustdesk",
    );
  }
  const host = String(body.hostname);
  const port = Number(body.port) || DEFAULT_PORT[type];
  const typed = typedOptions(body, type);
  const owner = { userId };

  if (type === "rustdesk") {
    const device = await typedRustdesk(host.trim(), port, body);
    if (!device) throw unreachable();
    const { password } = await typedLogin(ctx, body);
    const viewOnly = await asksViewOnly(ctx, userId, body);
    const settings = await rustdeskSettings(
      ctx,
      device.target,
      password,
      body,
      typed,
    );
    return {
      token: tokens.createRustdeskToken(
        { ...settings, ...device.guard, ...viewOnly },
        undefined,
        owner,
      ),
      config: typed,
    };
  }

  const route = await checkedRoute(host, type, body, typed);
  const { username, password } = await typedLogin(ctx, body);
  const config = {
    ...(type === "rdp"
      ? overDefaults(await readDisplayDefaults(ctx, userId), route)
      : route),
    ...(await asksViewOnly(ctx, userId, body)),
  };
  const token = tokens.createLoginToken(
    type,
    { hostname: host, username, password },
    {
      port,
      ...config,
      ...(type === "rdp"
        ? {
            domain: body.domain ? String(body.domain) : undefined,
            ...rdpGraphics(body, config),
            ...rdpMicrophone(body, config),
          }
        : {}),
    },
    undefined,
    owner,
  );
  return { token, config };
}

import { kerberosRequest } from "../kdc.js";
import type { RemoteHost } from "../../remote.js";
import type { GatewayOptions } from "./tunnel.js";
import { normalizeKdcUrl } from "../kdc-url.js";
import {
  GATEWAY_CAN_ASK,
  GATEWAY_CERTIFICATE,
  GATEWAY_CONSENT,
  GATEWAY_DIAL_HOST,
  GATEWAY_DIAL_PORT,
} from "./settings.js";

/** Guacamole's gateway-* settings to what the tunnel needs. */
export function gatewayOptions(
  host: RemoteHost,
  target: { host: string; port: number },
): GatewayOptions {
  const s = host.settings;
  const own = s.has("gateway-username");
  const account = own ? "gateway-" : "";
  const gateway = s.get("gateway-hostname").trim();
  const port = s.int("gateway-port", 443);
  return {
    host: gateway,
    port,
    dialHost: s.get(GATEWAY_DIAL_HOST) || gateway,
    dialPort: s.int(GATEWAY_DIAL_PORT, port),
    account: {
      username: s.get(`${account}username`),
      password: s.get(`${account}password`),
      domain: s.get(`${account}domain`),
    },
    target,
    clientName: s.get("client-name", "Termix"),
    kdcUrl: normalizeKdcUrl(s.get("kdc-url")),
    trustedCertificate: s.get(GATEWAY_CERTIFICATE).toLowerCase(),
    consent: s.get(GATEWAY_CONSENT),
    canAsk: s.bool(GATEWAY_CAN_ASK),
    wasm: host.wasm,
    network: kerberosRequest,
    log: (message, meta) => host.log("info", message, meta),
  };
}

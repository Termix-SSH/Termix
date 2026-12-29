import { H264_SETTING, MICROPHONE_SETTING } from "./engine/worker/remote.js";

/** The host's choice under Advanced: blank is automatic. */
const GRAPHICS_SETTING = "graphics";

/**
 * H.264 needs a browser that says it can decode it, so the phone app and old
 * browsers get the picture as before. The host can turn it off.
 */
export function rdpGraphics(
  body: Record<string, unknown>,
  config: Record<string, unknown>,
): Record<string, string> {
  const wanted = config[GRAPHICS_SETTING];
  if (body.h264 !== true || wanted === "compatible") return {};
  return { [H264_SETTING]: wanted === "h264" ? "always" : "auto" };
}

/** The host's switch. Off unless someone turned it on. */
const MICROPHONE_OPTION = "microphone";

/**
 * The remote side is only told about a microphone when the page can send one,
 * which older apps and pages without https can't.
 */
export function rdpMicrophone(
  body: Record<string, unknown>,
  config: Record<string, unknown>,
): Record<string, string> {
  return body.canUseMicrophone === true &&
    String(config[MICROPHONE_OPTION]) === "true"
    ? { [MICROPHONE_SETTING]: "true" }
    : {};
}

interface RdpSettingsInput {
  port: number;
  domain?: string;
  security?: string;
  ignoreCert: boolean;
  guacConfig: Record<string, unknown>;
}

export function buildRdpSettings({
  port,
  domain,
  security,
  ignoreCert,
  guacConfig,
}: RdpSettingsInput): Record<string, unknown> {
  return {
    ...guacConfig,
    port,
    domain,
    ...(security === undefined ? {} : { security }),
    "ignore-cert": ignoreCert,
  };
}

export function resolveRdpDomain(
  authType: string | null,
  promptedDomain: unknown,
  storedDomain: string,
): string {
  return authType === "none" && typeof promptedDomain === "string"
    ? promptedDomain
    : storedDomain;
}

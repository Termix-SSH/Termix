import type { FeatureContext } from "../types.js";
import {
  readSound,
  SERVER_AUDIO,
  withSound,
} from "../../../types/rdp-sound.js";
import { asPort, parseObject, asBool } from "../../utils/values.js";
import {
  currentSecurity,
  withoutRetired,
  type RemoteProtocol,
} from "./retired-options.js";

const PLUGIN_ID = "remote-desktop";

interface RemoteDesktopHostSettings {
  enableRdp: boolean;
  enableVnc: boolean;
  enableArd: boolean;
  enableTelnet: boolean;
  enableRustdesk: boolean;
  rdpPort: number;
  vncPort: number;
  ardPort: number;
  telnetPort: number;
  rustdeskPort: number;
  rustdeskId: string;
  rustdeskIdServer: string;
  rustdeskRelayServer: string;
  rustdeskKey: string;
  rustdeskDirect: boolean;
  rustdeskAllowPlain: boolean;
  enableMoonlight: boolean;
  moonlightPort: number;
  moonlightHostId: number;
  moonlightAppId: number;
  moonlightBitrate: number;
  moonlightFps: number;
  moonlightTransport: string;
  rdpSecurity: string;
  rdpIgnoreCert: boolean;
  rdpGatewayCertificate: unknown;
  rdpCertificates: unknown;
  guacamoleConfig: Record<string, unknown>;
  enableToolbar: boolean;
}

export const ENABLE_KEY: Record<
  RemoteProtocol,
  keyof RemoteDesktopHostSettings
> = {
  rdp: "enableRdp",
  vnc: "enableVnc",
  ard: "enableArd",
  telnet: "enableTelnet",
  rustdesk: "enableRustdesk",
};

export const PORT_KEY: Record<RemoteProtocol, keyof RemoteDesktopHostSettings> =
  {
    rdp: "rdpPort",
    vnc: "vncPort",
    ard: "ardPort",
    telnet: "telnetPort",
    rustdesk: "rustdeskPort",
  };

export const DEFAULT_MOONLIGHT_PORT = 47989;

export const DEFAULT_PORT: Record<RemoteProtocol, number> = {
  rdp: 3389,
  vnc: 5900,
  ard: 5900,
  telnet: 23,
  rustdesk: 21118,
};

export const REMOTE_PROTOCOLS = [
  "rdp",
  "vnc",
  "ard",
  "telnet",
  "rustdesk",
] as const;

export function isRemoteProtocol(value: unknown): value is RemoteProtocol {
  return (
    typeof value === "string" &&
    (REMOTE_PROTOCOLS as readonly string[]).includes(value)
  );
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
}

export async function readHostSettings(
  ctx: FeatureContext,
  hostId: number,
): Promise<RemoteDesktopHostSettings> {
  const values = await ctx.settings.getAll("host", hostId);
  return {
    enableRdp: values.enableRdp === true,
    enableVnc: values.enableVnc === true,
    enableArd: values.enableArd === true,
    enableTelnet: values.enableTelnet === true,
    enableRustdesk: values.enableRustdesk === true,
    rdpPort: asPort(values.rdpPort) ?? DEFAULT_PORT.rdp,
    vncPort: asPort(values.vncPort) ?? DEFAULT_PORT.vnc,
    ardPort: asPort(values.ardPort) ?? DEFAULT_PORT.ard,
    telnetPort: asPort(values.telnetPort) ?? DEFAULT_PORT.telnet,
    rustdeskPort: asPort(values.rustdeskPort) ?? DEFAULT_PORT.rustdesk,
    rustdeskId: asText(values.rustdeskId),
    rustdeskIdServer: asText(values.rustdeskIdServer),
    rustdeskRelayServer: asText(values.rustdeskRelayServer),
    rustdeskKey: asText(values.rustdeskKey),
    rustdeskDirect: values.rustdeskDirect === true,
    rustdeskAllowPlain: values.rustdeskAllowPlain === true,
    enableMoonlight: values.enableMoonlight === true,
    moonlightPort: asPort(values.moonlightPort) ?? DEFAULT_MOONLIGHT_PORT,
    moonlightHostId: asCount(values.moonlightHostId),
    moonlightAppId: asCount(values.moonlightAppId),
    moonlightBitrate: asCount(values.moonlightBitrate),
    moonlightFps: asCount(values.moonlightFps),
    moonlightTransport: asText(values.moonlightTransport) || "auto",
    rdpSecurity:
      typeof values.rdpSecurity === "string" ? values.rdpSecurity : "",
    rdpIgnoreCert: values.rdpIgnoreCert === true,
    rdpGatewayCertificate: values.rdpGatewayCertificate,
    rdpCertificates: values.rdpCertificates,
    guacamoleConfig: parseObject(values.guacamoleConfig) ?? {},
    enableToolbar: values.enableToolbar !== false,
  };
}

/**
 * Turns an imported host row into this plugin's host settings.
 *
 * A Termix export carries them under pluginSettings["remote-desktop"]. Older
 * exports, other tools and a plugin creating a host (proxmox) use the flat
 * fields the host row had before 2.9.0, including the connectionType-only
 * shape of hosts from before the per-protocol switches existed.
 */
export function normalizeImportedHost(
  raw: Record<string, unknown>,
): Record<string, unknown> | null {
  const nested =
    parseObject(parseObject(raw.pluginSettings)?.[PLUGIN_ID]) ??
    ({} as Record<string, unknown>);
  const pick = (key: string, legacy?: string) =>
    nested[key] !== undefined
      ? nested[key]
      : raw[key] !== undefined
        ? raw[key]
        : legacy !== undefined
          ? raw[legacy]
          : undefined;

  const out: Record<string, unknown> = {};
  for (const protocol of REMOTE_PROTOCOLS) {
    const key = ENABLE_KEY[protocol];
    const flag = asBool(pick(key));
    if (flag !== undefined) out[key] = flag;
    const port = asPort(pick(PORT_KEY[protocol]));
    if (port !== undefined) out[PORT_KEY[protocol]] = port;
  }

  const anyFlag = REMOTE_PROTOCOLS.some(
    (protocol) => out[ENABLE_KEY[protocol]] === true,
  );
  if (!anyFlag && isRemoteProtocol(raw.connectionType)) {
    out[ENABLE_KEY[raw.connectionType]] = true;
    const port = asPort(raw.port);
    if (port !== undefined && out[PORT_KEY[raw.connectionType]] === undefined) {
      out[PORT_KEY[raw.connectionType]] = port;
    }
  }

  const security = pick("rdpSecurity", "security");
  if (typeof security === "string" && security) {
    out.rdpSecurity = currentSecurity(security);
  }
  const reconnect = asBool(pick("rdpAutoReconnect"));
  if (reconnect !== undefined) out.rdpAutoReconnect = reconnect;
  const autoResize = asBool(pick("rdpAutoResize"));
  if (autoResize !== undefined) out.rdpAutoResize = autoResize;
  const ignoreCert = asBool(pick("rdpIgnoreCert", "ignoreCert"));
  if (ignoreCert !== undefined) out.rdpIgnoreCert = ignoreCert;
  const config = withoutRetired(parseObject(pick("guacamoleConfig")) ?? {});
  if (Object.keys(config).length > 0) out.guacamoleConfig = config;
  for (const key of [
    "rustdeskId",
    "rustdeskIdServer",
    "rustdeskRelayServer",
    "rustdeskKey",
  ]) {
    const value = asText(pick(key));
    if (value) out[key] = value;
  }
  const direct = asBool(pick("rustdeskDirect"));
  if (direct !== undefined) out.rustdeskDirect = direct;
  const allowPlain = asBool(pick("rustdeskAllowPlain"));
  if (allowPlain !== undefined) out.rustdeskAllowPlain = allowPlain;
  const moonlight = asBool(pick("enableMoonlight"));
  if (moonlight !== undefined) out.enableMoonlight = moonlight;
  const moonlightPort = asPort(pick("moonlightPort"));
  if (moonlightPort !== undefined) out.moonlightPort = moonlightPort;
  for (const key of [
    "moonlightHostId",
    "moonlightAppId",
    "moonlightBitrate",
    "moonlightFps",
  ]) {
    const value = asCount(pick(key));
    if (value) out[key] = value;
  }
  const transport = asText(pick("moonlightTransport"));
  if (transport) out.moonlightTransport = transport;
  const toolbar = asBool(pick("enableToolbar", "enableTerminalToolbar"));
  if (toolbar !== undefined) out.enableToolbar = toolbar;

  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Registered as "remote-desktop.hostPayloadLegacy": each protocol's login
 * in the flat 2.8 shape (rdpUser, rdpDomain, vncAuthType and so on), which
 * every phone app up to 2.2 reads. Goes when they read protocolAuth. Built
 * from the payload's own protocolAuth, which core already reduced for a
 * shared recipient.
 */
export function hostPayloadLegacy(
  _values: Record<string, unknown>,
  host: Record<string, unknown>,
): Record<string, unknown> | null {
  const logins = parseObject(host.protocolAuth);
  if (!logins) return null;
  const out: Record<string, unknown> = {};
  for (const protocol of ["rdp", "vnc", "ard", "telnet"] as const) {
    const login = parseObject(logins[protocol]);
    if (!login) continue;
    out[`${protocol}AuthType`] = login.authType;
    if (login.credentialId !== undefined) {
      out[`${protocol}CredentialId`] = login.credentialId;
    }
    if (typeof login.username === "string" && login.username) {
      out[`${protocol}User`] = login.username;
    }
    if (typeof login.hasPassword === "boolean") {
      const name = protocol.charAt(0).toUpperCase() + protocol.slice(1);
      out[`has${name}Password`] = login.hasPassword;
    }
    const domain = parseObject(login.fields)?.domain;
    if (protocol === "rdp" && typeof domain === "string" && domain) {
      out.rdpDomain = domain;
      out.domain = domain;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Display field key to the connection setting it sets. */
const USER_DEFAULT_PARAMS: Record<string, string> = {
  colorDepth: "color-depth",
  resizeMethod: "resize-method",
  forceLossless: "force-lossless",
  enableWallpaper: "enable-wallpaper",
  enableFontSmoothing: "enable-font-smoothing",
  enableDesktopComposition: "enable-desktop-composition",
  disableAudio: "disable-audio",
  enablePrinting: "enable-printing",
  enableDrive: "enable-drive",
  disableCopy: "disable-copy",
  disablePaste: "disable-paste",
};

/**
 * Display settings as connection settings. "inherit" leaves one to the host
 * and the engine; on and off become booleans.
 */
export function userDefaultParams(
  values: Record<string, unknown>,
): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [key, param] of Object.entries(USER_DEFAULT_PARAMS)) {
    const value = values[key];
    if (value === undefined || value === null || value === "inherit") continue;
    if (key === "disableAudio" && value === "server") {
      params[param] = true;
      params[SERVER_AUDIO] = true;
    } else if (key === "colorDepth") {
      const depth = Number(value);
      if (Number.isInteger(depth) && depth > 0) params[param] = depth;
    } else if (key === "resizeMethod") {
      if (typeof value === "string" && value) params[param] = value;
    } else if (value === "on" || value === "off") {
      params[param] = value === "on";
    }
  }
  return params;
}

/**
 * A host's own settings over the display defaults. The two sound settings only
 * mean something together, so they come from the same place.
 */
export function overDefaults(
  defaults: Record<string, unknown>,
  own: Record<string, unknown>,
): Record<string, unknown> {
  return withSound(
    { ...defaults, ...own },
    readSound(own) ?? readSound(defaults),
  );
}

/**
 * The display settings a session runs with, as connection settings. With no
 * host, this user's defaults.
 */
export async function readDisplayDefaults(
  ctx: FeatureContext,
  userId: string,
  hostId?: number,
): Promise<Record<string, unknown>> {
  return userDefaultParams(await ctx.settings.hostValuesFor(userId, hostId));
}

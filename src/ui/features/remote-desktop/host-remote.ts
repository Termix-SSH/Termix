import type {
  HostProtocolAuthSummary,
  PluginHostRecord,
  QuickConnectLogin,
} from "@/app-api";
import type { GuacamoleConfig } from "./guacamole-config";

export const PLUGIN_ID = "remote-desktop";

export type Protocol =
  "rdp" | "vnc" | "ard" | "rustdesk" | "moonlight" | "telnet";

export type MoonlightTransport = "auto" | "webrtc" | "websocket";

/** This plugin's host settings, as they arrive on host.pluginSettings. */
interface RemoteHostOptions {
  enableRdp: boolean;
  enableVnc: boolean;
  enableArd: boolean;
  enableRustdesk: boolean;
  enableMoonlight: boolean;
  enableTelnet: boolean;
  rdpPort: number;
  vncPort: number;
  ardPort: number;
  rustdeskPort: number;
  moonlightPort: number;
  telnetPort: number;
  rustdeskId: string;
  rustdeskIdServer: string;
  rustdeskRelayServer: string;
  rustdeskKey: string;
  /** Connect straight to the host address instead of by ID. */
  rustdeskDirect: boolean;
  rustdeskAllowPlain: boolean;
  /** The PC in Moonlight Web. 0 when none is picked. */
  moonlightHostId: number;
  /** 0 opens the first app. */
  moonlightAppId: number;
  /** 0 leaves it to Moonlight Web. */
  moonlightBitrate: number;
  moonlightFps: number;
  moonlightTransport: MoonlightTransport;
  rdpSecurity: string;
  rdpIgnoreCert: boolean;
  rdpAutoReconnect: boolean;
  rdpAutoResize: boolean;
  guacamoleConfig: GuacamoleConfig;
  enableToolbar: boolean;
}

export const ENABLE_KEY = {
  rdp: "enableRdp",
  vnc: "enableVnc",
  ard: "enableArd",
  rustdesk: "enableRustdesk",
  moonlight: "enableMoonlight",
  telnet: "enableTelnet",
} as const satisfies Record<Protocol, keyof RemoteHostOptions>;

export const PORT_KEY = {
  rdp: "rdpPort",
  vnc: "vncPort",
  ard: "ardPort",
  rustdesk: "rustdeskPort",
  moonlight: "moonlightPort",
  telnet: "telnetPort",
} as const satisfies Record<Protocol, keyof RemoteHostOptions>;

export const DEFAULT_PORT: Record<Protocol, number> = {
  rdp: 3389,
  vnc: 5900,
  ard: 5900,
  rustdesk: 21118,
  moonlight: 47989,
  telnet: 23,
};

/**
 * The host fields a session reads. Each protocol's login is core's, under
 * protocolAuth, since this plugin declares its protocols in the manifest.
 */
export interface RemoteHostLogin {
  id?: number | string;
  name?: string | null;
  ip?: string;
  syncId?: string | null;
  connectionOrigin?: "local" | "remote" | null;
  protocolAuth?: Record<string, HostProtocolAuthSummary>;
  quickConnectLogin?: QuickConnectLogin;
  authOverrides?: Record<
    string,
    {
      credentialId?: number | string | null;
      required?: boolean;
      ownerAuthShared?: boolean;
    }
  >;
  pluginSettings?: Record<string, Record<string, unknown>>;
}

/** The RDP domain a host's saved login carries. */
export function rdpDomain(host: RemoteHostLogin): string | undefined {
  return host.protocolAuth?.rdp?.fields?.domain || undefined;
}

/** A whole number above 0, or the fallback. */
function positive(value: unknown, fallback: number): number {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isInteger(parsed) && parsed > 0
    ? parsed
    : fallback;
}

function parseGuacamoleConfig(value: unknown): GuacamoleConfig {
  if (!value) return {};
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof value === "object" ? (value as GuacamoleConfig) : {};
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function remoteOptions(
  settings: Record<string, unknown> | undefined,
): RemoteHostOptions {
  const values = settings ?? {};
  return {
    enableRdp: values.enableRdp === true,
    enableVnc: values.enableVnc === true,
    enableArd: values.enableArd === true,
    enableRustdesk: values.enableRustdesk === true,
    enableMoonlight: values.enableMoonlight === true,
    enableTelnet: values.enableTelnet === true,
    rdpPort: positive(values.rdpPort, DEFAULT_PORT.rdp),
    vncPort: positive(values.vncPort, DEFAULT_PORT.vnc),
    ardPort: positive(values.ardPort, DEFAULT_PORT.ard),
    rustdeskPort: positive(values.rustdeskPort, DEFAULT_PORT.rustdesk),
    moonlightPort: positive(values.moonlightPort, DEFAULT_PORT.moonlight),
    telnetPort: positive(values.telnetPort, DEFAULT_PORT.telnet),
    rustdeskId: text(values.rustdeskId),
    rustdeskIdServer: text(values.rustdeskIdServer),
    rustdeskRelayServer: text(values.rustdeskRelayServer),
    rustdeskKey: text(values.rustdeskKey),
    rustdeskDirect: values.rustdeskDirect === true,
    rustdeskAllowPlain: values.rustdeskAllowPlain === true,
    moonlightHostId: positive(values.moonlightHostId, 0),
    moonlightAppId: positive(values.moonlightAppId, 0),
    moonlightBitrate: positive(values.moonlightBitrate, 0),
    moonlightFps: positive(values.moonlightFps, 0),
    moonlightTransport:
      values.moonlightTransport === "webrtc" ||
      values.moonlightTransport === "websocket"
        ? values.moonlightTransport
        : "auto",
    rdpSecurity: text(values.rdpSecurity),
    rdpIgnoreCert: values.rdpIgnoreCert === true,
    rdpAutoReconnect: values.rdpAutoReconnect !== false,
    rdpAutoResize: values.rdpAutoResize !== false,
    guacamoleConfig: parseGuacamoleConfig(values.guacamoleConfig),
    enableToolbar: values.enableToolbar !== false,
  };
}

export function hostRemoteOptions(
  host:
    | Pick<RemoteHostLogin, "pluginSettings">
    | PluginHostRecord
    | null
    | undefined,
): RemoteHostOptions {
  const bag = (host as RemoteHostLogin | null | undefined)?.pluginSettings;
  return remoteOptions(bag?.[PLUGIN_ID]);
}

export function protocolEnabled(
  host:
    | Pick<RemoteHostLogin, "pluginSettings">
    | PluginHostRecord
    | null
    | undefined,
  protocol: Protocol,
): boolean {
  return hostRemoteOptions(host)[ENABLE_KEY[protocol]];
}

/** The protocol's name in a session's own texts. */
export function protocolLabel(protocol: string): string {
  if (protocol === "rustdesk") return "RustDesk";
  if (protocol === "moonlight") return "Moonlight";
  return protocol.toUpperCase();
}

/** Quick Connect hosts are never saved; their ids carry this prefix. */
const QUICK_CONNECT_ID_PREFIX = "quick-connect-";

export function isQuickConnectHost(host: { id?: unknown } | null | undefined) {
  return String(host?.id ?? "").startsWith(QUICK_CONNECT_ID_PREFIX);
}

export function errorMessage(error: unknown, fallback = "Unknown error") {
  const data = (error as { response?: { data?: { error?: unknown } } })
    ?.response?.data?.error;
  if (typeof data === "string" && data) return data;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return fallback;
}

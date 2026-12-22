import type {
  HostProtocolAuthSummary,
  PluginHostRecord,
  QuickConnectLogin,
} from "@/app-api";
import type { GuacamoleConfig } from "./guacamole-config";

export const PLUGIN_ID = "remote-desktop";

export type Protocol = "rdp" | "vnc" | "ard" | "rustdesk" | "telnet";

/** Protocols Termix no longer supports. Hosts keep their data and open to a plain message. */
export type RetiredProtocol = "moonlight";

const RETIRED_ENABLE_KEY: Record<RetiredProtocol, string> = {
  moonlight: "enableMoonlight",
};

/** This plugin's host settings, as they arrive on host.pluginSettings. */
interface RemoteHostOptions {
  enableRdp: boolean;
  enableVnc: boolean;
  enableArd: boolean;
  enableRustdesk: boolean;
  enableTelnet: boolean;
  rdpPort: number;
  vncPort: number;
  ardPort: number;
  rustdeskPort: number;
  telnetPort: number;
  rustdeskId: string;
  rustdeskIdServer: string;
  rustdeskRelayServer: string;
  rustdeskKey: string;
  /** Connect straight to the host address instead of by ID. */
  rustdeskDirect: boolean;
  rustdeskAllowPlain: boolean;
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
  telnet: "enableTelnet",
} as const satisfies Record<Protocol, keyof RemoteHostOptions>;

export const PORT_KEY = {
  rdp: "rdpPort",
  vnc: "vncPort",
  ard: "ardPort",
  rustdesk: "rustdeskPort",
  telnet: "telnetPort",
} as const satisfies Record<Protocol, keyof RemoteHostOptions>;

export const DEFAULT_PORT: Record<Protocol, number> = {
  rdp: 3389,
  vnc: 5900,
  ard: 5900,
  rustdesk: 21118,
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

function port(value: unknown, fallback: number): number {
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
    enableTelnet: values.enableTelnet === true,
    rdpPort: port(values.rdpPort, DEFAULT_PORT.rdp),
    vncPort: port(values.vncPort, DEFAULT_PORT.vnc),
    ardPort: port(values.ardPort, DEFAULT_PORT.ard),
    rustdeskPort: port(values.rustdeskPort, DEFAULT_PORT.rustdesk),
    telnetPort: port(values.telnetPort, DEFAULT_PORT.telnet),
    rustdeskId: text(values.rustdeskId),
    rustdeskIdServer: text(values.rustdeskIdServer),
    rustdeskRelayServer: text(values.rustdeskRelayServer),
    rustdeskKey: text(values.rustdeskKey),
    rustdeskDirect: values.rustdeskDirect === true,
    rustdeskAllowPlain: values.rustdeskAllowPlain === true,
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

/** Whether a host still has a protocol Termix dropped switched on. */
export function retiredProtocolEnabled(
  host:
    | Pick<RemoteHostLogin, "pluginSettings">
    | PluginHostRecord
    | null
    | undefined,
  protocol: RetiredProtocol,
): boolean {
  const bag = (host as RemoteHostLogin | null | undefined)?.pluginSettings;
  return bag?.[PLUGIN_ID]?.[RETIRED_ENABLE_KEY[protocol]] === true;
}

/** The protocol's name in a session's own texts. */
export function protocolLabel(protocol: string): string {
  return protocol === "rustdesk" ? "RustDesk" : protocol.toUpperCase();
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

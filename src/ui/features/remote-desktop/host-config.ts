import {
  PLUGIN_ID,
  hostRemoteOptions,
  rdpDomain,
  type GuacamoleConfig,
  type Protocol,
  type RemoteHostLogin,
} from "./host-remote";
import { readToolbarValues, type ToolbarSettings } from "./toolbar-settings.ts";

/**
 * What a session needs from its host. A saved host brings its options; a
 * quick-connect host has no row, so it also carries its address and login.
 */
export interface GuacamoleHostConfig {
  name?: string;
  ip: string;
  connectionType?: Protocol;
  domain?: string;
  guacamoleConfig?: GuacamoleConfig;
  rdpAuthType?: string;
  rdpAutoReconnect?: boolean;
  rdpAutoResize?: boolean;
  authOverrides?: RemoteHostLogin["authOverrides"];
  syncId?: string | null;
  connectionOrigin?: "local" | "remote" | null;
  showToolbar?: boolean;
  toolbar?: ToolbarSettings;
  port?: number;
  username?: string;
  password?: string;
  credentialId?: number;
  viewOnly?: boolean;
  /** A quick-connect RustDesk host's own server and options. */
  rustdeskFields?: Record<string, string>;
  /** A quick-connect RDP host's own RD Gateway and options. */
  rdpFields?: Record<string, string | boolean | undefined>;
}

export type GuacamoleQuickHost = GuacamoleHostConfig;

export function savedHostConfig(
  host: RemoteHostLogin,
  protocol: Protocol | undefined,
): GuacamoleHostConfig {
  const options = hostRemoteOptions(host);
  const connectionType: Protocol =
    protocol ??
    (options.enableRdp
      ? "rdp"
      : options.enableVnc
        ? "vnc"
        : options.enableArd
          ? "ard"
          : options.enableRustdesk
            ? "rustdesk"
            : "telnet");
  const byId = connectionType === "rustdesk" && !options.rustdeskDirect;
  return {
    name: host.name ?? undefined,
    // By ID there is no address to show.
    ip: (byId && options.rustdeskId) || (host.ip ?? ""),
    connectionType,
    domain: rdpDomain(host),
    guacamoleConfig: options.guacamoleConfig,
    rdpAutoResize: options.rdpAutoResize,
    rdpAuthType: host.protocolAuth?.rdp?.authType,
    rdpAutoReconnect: options.rdpAutoReconnect,
    authOverrides: host.authOverrides,
    syncId: host.syncId,
    connectionOrigin: host.connectionOrigin,
    showToolbar: options.enableToolbar,
    toolbar: readToolbarValues(
      (host.pluginSettings?.[PLUGIN_ID] ?? {}) as Record<string, unknown>,
    ),
  };
}

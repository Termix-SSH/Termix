import { getGuacamoleToken, remoteByDefault } from "./guacamole-api";
import { buildGuacamoleWebSocketBaseUrl } from "./guacamole-websocket-url.ts";
import { localBackendPort } from "@/lib/electron";
import {
  buildOriginWsUrl,
  resolveConnectionOrigin,
  type ConnectionOrigin,
} from "@/lib/connection-origin";
import { getBasePath } from "@/lib/base-path";
import { pluginWsUrl } from "@/lib/plugin-transport";
import { isElectron } from "@/lib/electron";
import { getGuacamoleDisplaySize } from "./guacamole-display-size.ts";
import type { Protocol } from "./host-remote";

export interface GuacamoleConnectionConfig {
  token?: string;
  protocol?: Protocol;
  type?: Protocol;
  hostname?: string;
  port?: number;
  username?: string;
  password?: string;
  domain?: string;
  width?: number;
  rdpAutoResize?: boolean;
  height?: number;
  dpi?: number;
  /**
   * Which backend serves this session. Supplied by the owning app so the
   * websocket dials the same backend that minted the token; without
   * one it follows the default for the connection type.
   */
  connectionOrigin?: ConnectionOrigin | null;
  [key: string]: unknown;
}

/**
 * The display socket's address and query for one session: the token (minted
 * here when the caller has none) and the starting size.
 */
export async function displaySocket(
  config: GuacamoleConnectionConfig,
  containerWidth: number,
  containerHeight: number,
  hasConfiguredSize: boolean,
  remoteServerRequired: string,
): Promise<{ url: string; query: string }> {
  let token: string;
  const connectionProtocol = config.protocol ?? config.type;

  // Resolved before the token is minted, not just before the socket is
  // opened: the token has to come from whichever backend will serve the
  // session, so both steps have to agree on the origin.
  const origin = await resolveConnectionOrigin(
    { connectionOrigin: config.connectionOrigin },
    {
      // Asks the API, which a guest can't.
      defaultRemote: config.connectionOrigin ? false : await remoteByDefault(),
    },
  );

  if (config.token) {
    token = config.token;
  } else {
    const data = await getGuacamoleToken(
      {
        protocol: connectionProtocol ?? "rdp",
        hostname: String(config.hostname ?? ""),
        port: config.port,
        username: config.username,
        password: config.password,
        domain: config.domain,
        security:
          typeof config.security === "string" ? config.security : undefined,
        ignoreCert:
          typeof config.ignoreCert === "boolean"
            ? config.ignoreCert
            : undefined,
        guacamoleConfig: config.guacamoleConfig as Parameters<
          typeof getGuacamoleToken
        >[0]["guacamoleConfig"],
      },
      origin,
    );
    token = data.token;
  }

  const displaySize = getGuacamoleDisplaySize(
    config.width ?? containerWidth ?? 1280,
    config.height ?? containerHeight ?? 720,
    connectionProtocol,
    window.devicePixelRatio,
    config.dpi,
    hasConfiguredSize,
  );

  let wsBase: string | null;
  if (isElectron()) {
    // includeJwt stays off: a display authenticates with the encrypted
    // connection token in the query, not a session.
    const target = await buildOriginWsUrl({
      origin,
      localPort: localBackendPort(),
      localPath: "/plugin-ws/remote-desktop/display",
      remotePath: "/plugin-ws/remote-desktop/display",
      includeJwt: false,
    });
    if (!target) throw new Error(remoteServerRequired);
    wsBase = target.url;
  } else {
    // Core knows the right address, including Vite's dev proxy.
    const target = await pluginWsUrl("remote-desktop", "/display", {
      login: false,
    });
    wsBase =
      target?.url ??
      buildGuacamoleWebSocketBaseUrl({
        isElectronApp: false,
        isEmbeddedApp: false,
        basePath: getBasePath(),
        location: window.location,
      });
  }

  const params = new URLSearchParams({
    token,
    width: String(displaySize.width),
    height: String(displaySize.height),
  });
  if (displaySize.dpi) params.set("dpi", String(displaySize.dpi));
  return { url: wsBase, query: params.toString() };
}

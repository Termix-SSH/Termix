import { isElectron } from "@/lib/electron";
import { websocketAuthProtocols } from "@/lib/ws-auth";
import { getLinkedServerUrl, getLinkedSession } from "@/lib/linked-server";

export type ConnectionOrigin = "local" | "remote";

interface OriginResolvableHost {
  connectionOrigin?: ConnectionOrigin | null;
}

/**
 * A sandboxed plugin frame has no electronAPI to read the desktop settings
 * with, so the frame runtime asks the shell for the desktop-wide default.
 */
let frameDefaultOrigin: (() => Promise<unknown>) | null = null;

export function setFrameDefaultOrigin(
  read: (() => Promise<unknown>) | null,
): void {
  frameDefaultOrigin = read;
}

/**
 * Resolves which backend a given host's interactive connection (SSH, Docker
 * console, remote desktop) should dial: the desktop app's embedded local
 * backend, or the server it is linked to. A plugin whose connection is
 * always local regardless of this setting (serial: the hardware is
 * physically attached to this desktop machine) skips this helper entirely
 * and calls app.wsUrl() without an origin option, which defaults to "local".
 *
 * Everything else follows the host's own override if set, falling back to
 * the desktop-wide default.
 *
 * `defaultRemote` makes a host left on Default resolve to "remote" instead of
 * following the desktop-wide setting. Remote desktop passes it when this
 * desktop is set to use an external guacd, so a host is not moved onto a
 * guacd that isn't there. With the built-in
 * engine it runs locally like SSH.
 */
export async function resolveConnectionOrigin(
  host: OriginResolvableHost,
  options: { defaultRemote?: boolean } = {},
): Promise<ConnectionOrigin> {
  if (!isElectron()) {
    return "local";
  }
  if (host.connectionOrigin === "local" || host.connectionOrigin === "remote") {
    return host.connectionOrigin;
  }
  if (options.defaultRemote) {
    return "remote";
  }

  try {
    if (frameDefaultOrigin) {
      return (await frameDefaultOrigin()) === "remote" ? "remote" : "local";
    }
    const settings = (await window.electronAPI?.invoke?.(
      "get-desktop-settings",
    )) as { defaultConnectionOrigin?: ConnectionOrigin } | null;
    return settings?.defaultConnectionOrigin === "remote" ? "remote" : "local";
  } catch {
    return "local";
  }
}

export interface RemoteConnectionTarget {
  serverUrl: string;
  jwt: string | null;
}

async function getRemoteConnectionTarget(): Promise<RemoteConnectionTarget | null> {
  const linked = await getLinkedSession();
  return linked ? { serverUrl: linked.serverUrl, jwt: linked.token } : null;
}

/**
 * Builds the base WebSocket URL for an interactive connection protocol,
 * given a resolved origin. Returns null when origin is "remote" but this
 * desktop is not linked to a server -- callers must show a blocking message
 * rather than attempting to connect.
 */
export interface WebSocketConnectionTarget {
  url: string;
  protocols: string[];
}

export async function buildOriginWsUrl({
  origin,
  localPort,
  localPath,
  remotePath,
  includeJwt = true,
}: {
  origin: ConnectionOrigin;
  localPort: number;
  localPath: string;
  remotePath: string;
  includeJwt?: boolean;
}): Promise<WebSocketConnectionTarget | null> {
  if (origin === "local") {
    const token = includeJwt ? localStorage.getItem("jwt") : null;
    return {
      url: `ws://127.0.0.1:${localPort}${localPath}`,
      protocols: websocketAuthProtocols(token),
    };
  }

  // Without the session only the address is needed, which a plugin frame
  // gets from the shell; the session itself never reaches a frame.
  const remote = includeJwt
    ? await getRemoteConnectionTarget()
    : await getLinkedServerUrl().then((serverUrl) =>
        serverUrl ? { serverUrl, jwt: null } : null,
      );
  if (!remote) return null;

  const wsProtocol = remote.serverUrl.startsWith("https://")
    ? "wss://"
    : "ws://";
  const wsHost = remote.serverUrl
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "");
  return {
    url: `${wsProtocol}${wsHost}${remotePath}`,
    protocols: websocketAuthProtocols(includeJwt ? remote.jwt : null),
  };
}

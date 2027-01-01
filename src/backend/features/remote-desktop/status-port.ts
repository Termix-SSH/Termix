import { PORT_KEY, type readHostSettings } from "./host-settings.js";
import type { RemoteProtocol } from "./retired-options.js";
import { gatewayIn } from "./rd-gateway.js";

type HostSettings = Awaited<ReturnType<typeof readHostSettings>>;

/** The port a status check may ping, or null when only a session can tell. */
export function statusPort(
  protocol: RemoteProtocol,
  settings: HostSettings,
): number | null {
  // TigerVNC and others block an address after a few connections that never
  // log in, so a ping would lock the user out.
  if (protocol === "vnc") return null;
  // A device reached by its RustDesk ID has no port to ping.
  if (protocol === "rustdesk" && !settings.rustdeskDirect) return null;
  // Only the gateway reaches the computer behind it.
  if (protocol === "rdp" && gatewayIn(settings.guacamoleConfig)) return null;
  return settings[PORT_KEY[protocol]] as number;
}

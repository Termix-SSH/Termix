import type { PluginContext } from "../../plugins/sdk/backend.js";
import { typedAddress } from "../../hosts/typed-address.js";
import {
  DIAL_ADDRESS_SETTING,
  TYPED_SERVERS_SETTING,
} from "./engine/worker/remote.js";
import {
  looksLikeAddress,
  parseAddress,
} from "./engine/worker/rustdesk/address.js";
import { readSessionQuality } from "./session-choices.js";

/** A RustDesk device and the server that finds it. */
interface RustdeskTarget {
  hostname: string;
  port: number;
  rustdeskId: string;
  rustdeskIdServer: string;
  rustdeskRelayServer: string;
  rustdeskKey: string;
  rustdeskDirect: boolean;
  rustdeskAllowPlain: boolean;
}

const isOn = (value: unknown) => value === true || value === "true";

function codecList(value: unknown): string {
  return typeof value === "string" && /^[a-z0-9,]{1,40}$/.test(value)
    ? value
    : "";
}

function loginCode(value: unknown): string {
  return typeof value === "string" ? value.replace(/\D/g, "").slice(0, 10) : "";
}

/** What the RustDesk client needs: the host's own server, else the admin's. */
export async function rustdeskSettings(
  ctx: PluginContext,
  target: RustdeskTarget,
  password: string,
  /** The connect request: codecs, 2FA code, quality and sound. */
  body: Record<string, unknown>,
  config: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const server = async (
    key: "rustdeskIdServer" | "rustdeskRelayServer" | "rustdeskKey",
  ) =>
    target.rustdeskIdServer
      ? target[key]
      : String((await ctx.settings.get<string>(key)) ?? "").trim();
  const codecs = codecList(body.rustdeskCodecs);
  const code = loginCode(body.promptedCode);
  const quality = readSessionQuality(body.quality);
  return {
    hostname: target.hostname,
    port: target.port,
    password,
    "rustdesk-id": target.rustdeskId,
    direct: target.rustdeskDirect,
    "allow-plain": target.rustdeskDirect && target.rustdeskAllowPlain,
    "id-server": await server("rustdeskIdServer"),
    "relay-server": await server("rustdeskRelayServer"),
    "server-key": await server("rustdeskKey"),
    ...(code ? { code } : {}),
    ...(codecs ? { codecs } : {}),
    ...(quality === "auto" ? {} : { quality }),
    "disable-audio": isOn(config["disable-audio"]) || body.sound === false,
    "disable-copy": isOn(config["disable-copy"]),
    "disable-paste": isOn(config["disable-paste"]),
  };
}

const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/**
 * A device typed in Quick Connect: a RustDesk ID, or an address for a direct
 * connection. Null when an address it names may not be reached.
 */
export async function typedRustdesk(
  address: string,
  port: number,
  body: Record<string, unknown>,
): Promise<{
  target: RustdeskTarget;
  guard: Record<string, unknown>;
} | null> {
  const direct = looksLikeAddress(address);
  const idServer = direct ? "" : text(body.rustdeskIdServer);
  const relayServer = idServer ? text(body.rustdeskRelayServer) : "";
  for (const server of [idServer, relayServer]) {
    if (server && !(await typedAddress(parseAddress(server, port).host))) {
      return null;
    }
  }
  const device = parseAddress(address, port);
  const dial = direct ? await typedAddress(device.host) : null;
  if (direct && !dial) return null;
  return {
    target: {
      hostname: device.host,
      port: device.port,
      rustdeskId: direct ? "" : address,
      rustdeskIdServer: idServer,
      rustdeskRelayServer: relayServer,
      rustdeskKey: idServer ? text(body.rustdeskKey) : "",
      rustdeskDirect: direct,
      rustdeskAllowPlain: isOn(body.rustdeskAllowPlain),
    },
    guard: {
      ...(dial ? { [DIAL_ADDRESS_SETTING]: dial } : {}),
      // The worker checks the servers again as it dials them.
      ...(idServer ? { [TYPED_SERVERS_SETTING]: "true" } : {}),
    },
  };
}

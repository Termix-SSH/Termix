import net from "node:net";
import {
  isRefusedAddress,
  typedAddress,
} from "../../../../../hosts/typed-address.js";

export interface ServerAddress {
  host: string;
  port: number;
}

/** "host", "host:port" or "[v6]:port". */
export function parseAddress(
  value: string,
  defaultPort: number,
): ServerAddress {
  const trimmed = value.trim();
  const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(trimmed);
  if (v6) return { host: v6[1], port: v6[2] ? Number(v6[2]) : defaultPort };
  const parts = trimmed.split(":");
  if (parts.length === 2 && /^\d+$/.test(parts[1])) {
    return { host: parts[0], port: Number(parts[1]) };
  }
  return { host: trimmed, port: defaultPort };
}

/** An address with a dot or a colon is dialed; anything else is an ID. */
export function looksLikeAddress(value: string): boolean {
  return /[.:]/.test(value);
}

export type Dialer = (
  host: string,
  port: number,
) => net.Socket | Promise<net.Socket>;

export const openDialer: Dialer = (host, port) => net.connect({ host, port });

/** Dials what Quick Connect may reach, so not this server or its link. */
export const guardedDialer: Dialer = async (host, port) => {
  const address = await typedAddress(host);
  if (!address) throw new Error("This address is not allowed");
  return net.connect({ host: address, port });
};

/**
 * For a relay address the ID server sent. Only an ID server on this machine
 * may name another relay on this machine.
 */
export function relayDialer(
  idServer: string,
  relay: string,
  dial: Dialer,
): Dialer {
  if (dial !== openDialer || relay === idServer) return dial;
  const local =
    idServer === "localhost" ||
    (net.isIP(idServer) > 0 && isRefusedAddress(idServer));
  return local ? dial : guardedDialer;
}

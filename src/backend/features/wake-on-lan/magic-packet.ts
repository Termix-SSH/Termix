import dgram from "node:dgram";
import {
  isIpv4,
  normalizeMac,
} from "../../../types/wake-on-lan/host-settings.js";

export const EVERYONE = "255.255.255.255";

const macBytes = (mac: string) => Buffer.from(mac.replace(/:/g, ""), "hex");

/**
 * A SecureON password's bytes. Written like a MAC address it is read as
 * bytes, anything else of 4 or 6 characters as text. Null when invalid.
 */
export function parseSecureOn(password: string): Buffer | null {
  if (password === "") return Buffer.alloc(0);
  if (/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(password)) {
    return macBytes(normalizeMac(password)!);
  }
  const bytes = Buffer.from(password, "utf8");
  return bytes.length === 4 || bytes.length === 6 ? bytes : null;
}

/** Six 0xff bytes, the MAC 16 times, then the SecureON password if any. */
export function buildMagicPacket(mac: string, password = ""): Buffer {
  const address = normalizeMac(mac);
  if (!address) throw new Error("Invalid MAC address");
  const bytes = macBytes(address);
  return Buffer.concat([
    Buffer.alloc(6, 0xff),
    ...Array.from({ length: 16 }, () => bytes),
    parseSecureOn(password) ?? Buffer.alloc(0),
  ]);
}

/** A subnet's broadcast address, or null without a valid address and mask. */
export function broadcastFor(ip: string, netmask: string): string | null {
  if (!isIpv4(ip) || !isIpv4(netmask)) return null;
  const mask = netmask.split(".").map(Number);
  return ip
    .split(".")
    .map((octet, i) => (Number(octet) | (~mask[i]! & 255)) & 255)
    .join(".");
}

/** Sends the packet from this server. */
export function sendPacket(
  packet: Buffer,
  address: string,
  port: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket("udp4");
    const done = (error?: Error | null) => {
      socket.close();
      if (error) reject(error);
      else resolve();
    };
    socket.once("error", done);
    socket.bind(() => {
      try {
        socket.setBroadcast(true);
        socket.send(packet, port, address, done);
      } catch (error) {
        done(error as Error);
      }
    });
  });
}

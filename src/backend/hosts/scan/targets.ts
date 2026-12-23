/** What a scan is asked to try: the addresses of a range and the ports. */

import { existsSync } from "node:fs";
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { scanRefusal } from "../net-guard.js";
import type { ScanError } from "../../../types/host-scan.js";

/** A /20, the most one run takes. */
export const MAX_ADDRESSES = 4096;
export const MAX_PORTS = 16;
export const DEFAULT_PORTS = [22, 3389, 5900];

export class ScanRefused extends Error {
  constructor(readonly code: ScanError) {
    super(code);
    this.name = "ScanRefused";
  }
}

const toNumber = (address: string) =>
  address.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

const toAddress = (value: number) =>
  [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join(".");

function ipv4(text: string): number {
  if (isIP(text) !== 4) {
    throw new ScanRefused(text.includes(":") ? "ipv4Only" : "invalidRange");
  }
  return toNumber(text);
}

/** The first and last address of `a.b.c.d`, `.../24`, `...-50` or `...-a.b.c.e`. */
function bounds(range: string): [number, number] {
  const text = range.trim();
  const slash = text.indexOf("/");
  if (slash >= 0) {
    const base = ipv4(text.slice(0, slash).trim());
    const bits = text.slice(slash + 1).trim();
    if (!/^\d{1,2}$/.test(bits) || Number(bits) > 32) {
      throw new ScanRefused("invalidRange");
    }
    const size = 2 ** (32 - Number(bits));
    if (size > MAX_ADDRESSES) throw new ScanRefused("tooLarge");
    const first = base - (base % size);
    // The network and broadcast addresses are not machines.
    return size > 2 ? [first + 1, first + size - 2] : [first, first + size - 1];
  }
  const [from, to, ...rest] = text.split("-").map((part) => part.trim());
  if (rest.length) throw new ScanRefused("invalidRange");
  const first = ipv4(from);
  if (to === undefined) return [first, first];
  const last = /^\d{1,3}$/.test(to)
    ? ipv4(`${from.slice(0, from.lastIndexOf(".") + 1)}${to}`)
    : ipv4(to);
  if (last < first) throw new ScanRefused("invalidRange");
  if (last - first + 1 > MAX_ADDRESSES) throw new ScanRefused("tooLarge");
  return [first, last];
}

/**
 * The addresses to scan. A range that reaches anything blocked is refused as a
 * whole, a metadata address inside an allowed one is left out.
 */
export function rangeAddresses(range: string, allowPublic: boolean): string[] {
  const [first, last] = bounds(range);
  const addresses: string[] = [];
  for (let value = first; value <= last; value++) {
    const address = toAddress(value);
    const refusal = scanRefusal(address, allowPublic);
    if (refusal === "metadata") continue;
    if (refusal) {
      throw new ScanRefused(
        refusal === "public" ? "publicRange" : "blockedRange",
      );
    }
    addresses.push(address);
  }
  if (!addresses.length) throw new ScanRefused("blockedRange");
  return addresses;
}

export function scanPorts(input: unknown): number[] {
  if (input === undefined) return [...DEFAULT_PORTS];
  if (!Array.isArray(input)) throw new ScanRefused("invalidPorts");
  const ports = [...new Set(input)];
  if (
    !ports.length ||
    ports.length > MAX_PORTS ||
    !ports.every((port) => Number.isInteger(port) && port >= 1 && port <= 65535)
  ) {
    throw new ScanRefused("invalidPorts");
  }
  return (ports as number[]).sort((a, b) => a - b);
}

/** Private networks this machine is on, small enough to scan in one run. */
export function localSubnets(interfaces = networkInterfaces()): string[] {
  const found = new Set<string>();
  for (const entry of Object.values(interfaces).flat()) {
    if (!entry || entry.internal || entry.family !== "IPv4") continue;
    if (scanRefusal(entry.address, false)) continue;
    const prefix = Number(entry.cidr?.split("/")[1] ?? 24);
    // A lone address, like a VPN's, has no neighbours to list.
    if (prefix >= 31) continue;
    // Too big for one run: the /24 around our own address.
    const bits = prefix < 20 ? 24 : prefix;
    const size = 2 ** (32 - bits);
    const own = toNumber(entry.address);
    found.add(`${toAddress(own - (own % size))}/${bits}`);
  }
  return [...found];
}

export function inContainer(): boolean {
  return existsSync("/.dockerenv") || existsSync("/run/.containerenv");
}

/** Lists of addresses and CIDR ranges an admin types, and checks on them. */

import { BlockList, isIP } from "node:net";

export const MAX_ADDRESSES = 100;

/** The IPv4 address inside ::ffff:1.2.3.4 or ::ffff:102:304, else null. */
function mappedIpv4(address: string): string | null {
  if (isIP(address) !== 6 || !/^[0:]+:ffff:/i.test(address)) return null;
  // The URL parser writes every spelling the same way.
  const match = /^\[::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})\]$/.exec(
    new URL(`http://[${address}]`).hostname,
  );
  if (!match) return null;
  const [high, low] = [parseInt(match[1], 16), parseInt(match[2], 16)];
  return [high >> 8, high & 255, low >> 8, low & 255].join(".");
}

/** One spelling per client: no zone, and IPv4 even when it came in mapped. */
export function plainAddress(address: string): string {
  const bare = address.split("%")[0];
  return mappedIpv4(bare) ?? bare;
}

/**
 * What a limit counts a client by. One IPv6 client usually has a whole /64 to
 * pick addresses from, so those count together.
 */
export function clientNetwork(address: string): string {
  const plain = plainAddress(address);
  if (isIP(plain) !== 6) return plain;
  const [head, tail] = new URL(`http://[${plain}]`).hostname
    .slice(1, -1)
    .split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const after = tail ? tail.split(":") : [];
    while (groups.length + after.length < 8) groups.push("0");
    groups.push(...after);
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The entry in its stored form, or null when it is not an address or range. */
export function cleanAddressEntry(entry: unknown): string | null {
  if (typeof entry !== "string") return null;
  const [rawAddress, rawPrefix, ...rest] = entry
    .trim()
    .toLowerCase()
    .split("/");
  if (rest.length > 0 || !isIP(rawAddress) || rawAddress.includes("%")) {
    return null;
  }
  const address = plainAddress(rawAddress);
  if (rawPrefix === undefined) return address;
  if (!/^\d{1,3}$/.test(rawPrefix)) return null;
  const mapped = isIP(rawAddress) === 6 && isIP(address) === 4;
  const prefix = Number(rawPrefix) - (mapped ? 96 : 0);
  if (prefix < 0 || prefix > (isIP(address) === 4 ? 32 : 128)) return null;
  return `${address}/${prefix}`;
}

export interface AddressListInput {
  addresses: string[];
  /** The first entry that is not an address or a range. */
  invalid?: string;
  tooMany?: boolean;
}

/** Cleans a typed list. Empty lines are dropped, the rest must be right. */
export function readAddressList(value: unknown): AddressListInput | null {
  if (!Array.isArray(value)) return null;
  const addresses = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string" && !entry.trim()) continue;
    const clean = cleanAddressEntry(entry);
    if (!clean) {
      return { addresses: [], invalid: String(entry).slice(0, 80) };
    }
    addresses.add(clean);
  }
  if (addresses.size > MAX_ADDRESSES) return { addresses: [], tooMany: true };
  return { addresses: [...addresses] };
}

/** Why a typed list is refused, or null. */
export function addressListError(input: AddressListInput | null) {
  if (!input) return "The addresses must be a list";
  if (input.tooMany) return `At most ${MAX_ADDRESSES} addresses`;
  if (input.invalid !== undefined) {
    return `Not an address or range: ${input.invalid}`;
  }
  return null;
}

/** Whether a client address is on the list. An unknown address never is. */
export function addressInList(
  address: string | undefined,
  list: readonly string[],
): boolean {
  const client = plainAddress(address ?? "");
  const family = isIP(client);
  if (!family) return false;
  const type = family === 4 ? "ipv4" : "ipv6";
  const block = new BlockList();
  for (const entry of list) {
    const [network, prefix] = entry.split("/");
    if (isIP(network) !== family) continue;
    if (prefix === undefined) block.addAddress(network, type);
    else block.addSubnet(network, Number(prefix), type);
  }
  return block.check(client, type);
}

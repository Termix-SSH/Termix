import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import {
  isLoopbackAddress,
  isMetadataAddress,
} from "../network/safe-outbound-fetch.js";

/**
 * A Quick Connect address is typed by the user, so it may not point at the
 * Termix server itself or at link-local addresses (cloud metadata). LAN
 * addresses stay allowed: reaching them is what Quick Connect is for.
 */
const refused = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
] as const) {
  refused.addSubnet(network, prefix, "ipv4");
  for (const wrapped of ["::ffff:", "::", "64:ff9b::"]) {
    refused.addSubnet(`${wrapped}${network}`, prefix + 96, "ipv6");
  }
}
refused.addAddress("::", "ipv6");
refused.addAddress("::1", "ipv6");
refused.addSubnet("fe80::", 10, "ipv6");

export function isRefusedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return (
    isMetadataAddress(address) ||
    isLoopbackAddress(address) ||
    refused.check(address, family === 4 ? "ipv4" : "ipv6")
  );
}

type Lookup = (
  host: string,
  options: { all: true },
) => Promise<Array<{ address: string }>>;

/**
 * The address to dial for a typed host, or null when any address it
 * resolves to is refused. Dialing this one address means a second lookup
 * can not answer differently.
 */
export async function typedAddress(
  host: string,
  lookup: Lookup = dnsLookup as unknown as Lookup,
): Promise<string | null> {
  const bare = host
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!bare || bare === "localhost" || bare.endsWith(".localhost")) {
    return null;
  }
  if (isIP(bare)) return isRefusedAddress(bare) ? null : bare;
  try {
    const answers = await lookup(bare, { all: true });
    if (
      answers.length === 0 ||
      answers.some(({ address }) => isRefusedAddress(address))
    )
      return null;
    return answers[0].address;
  } catch {
    return null;
  }
}

/** True when every address the typed host resolves to may be reached. */
export async function typedAddressAllowed(
  host: string,
  lookup: Lookup = dnsLookup as unknown as Lookup,
): Promise<boolean> {
  return (await typedAddress(host, lookup)) !== null;
}

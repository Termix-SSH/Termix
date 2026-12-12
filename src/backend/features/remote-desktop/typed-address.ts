import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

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
  refused.addSubnet(`::ffff:${network}`, prefix + 96, "ipv6");
}
refused.addAddress("::", "ipv6");
refused.addAddress("::1", "ipv6");
refused.addSubnet("fe80::", 10, "ipv6");

export function isRefusedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 0) return true;
  return refused.check(address, family === 4 ? "ipv4" : "ipv6");
}

type Lookup = (
  host: string,
  options: { all: true },
) => Promise<Array<{ address: string }>>;

/** True when every address the typed host resolves to may be reached. */
export async function typedAddressAllowed(
  host: string,
  lookup: Lookup = dnsLookup as unknown as Lookup,
): Promise<boolean> {
  const bare = host
    .trim()
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  if (!bare || bare === "localhost" || bare.endsWith(".localhost")) {
    return false;
  }
  if (isIP(bare)) return !isRefusedAddress(bare);
  try {
    const answers = await lookup(bare, { all: true });
    return (
      answers.length > 0 &&
      answers.every(({ address }) => !isRefusedAddress(address))
    );
  } catch {
    return false;
  }
}

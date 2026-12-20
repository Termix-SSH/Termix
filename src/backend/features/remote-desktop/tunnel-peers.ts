import dns from "node:dns/promises";
import net from "node:net";

/** Says whether a connection from this address may use a tunnel. */
export type PeerCheck = (address: string | undefined) => boolean;

type Lookup = (
  host: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

const LOOPBACK_BINDS = new Set(["127.0.0.1", "::1", "localhost"]);

function plain(address: string): string {
  return address.toLowerCase().startsWith("::ffff:")
    ? address.slice(7)
    : address;
}

function family(address: string): "ipv4" | "ipv6" | null {
  if (net.isIPv4(address)) return "ipv4";
  if (net.isIPv6(address)) return "ipv6";
  return null;
}

/**
 * Who may dial a tunnel listener that an external guacd uses. A loopback
 * listener needs no check. Otherwise only guacd's own addresses get in, plus
 * the addresses and subnets in GUACD_TUNNEL_PEERS (comma separated), for
 * setups where guacd dials from another address than its name resolves to.
 */
export async function tunnelPeerCheck(
  bindHost: string,
  guacdHost: string,
  env: NodeJS.ProcessEnv = process.env,
  lookup: Lookup = (host, options) => dns.lookup(host, options),
): Promise<PeerCheck | null> {
  if (LOOPBACK_BINDS.has(bindHost.toLowerCase())) return null;
  const allowed = new net.BlockList();
  try {
    for (const entry of await lookup(guacdHost, { all: true })) {
      const address = plain(entry.address);
      const type = family(address);
      if (type) allowed.addAddress(address, type);
    }
  } catch {
    // An unresolvable guacd host only leaves the configured peers.
  }
  for (const item of (env.GUACD_TUNNEL_PEERS ?? "").split(",")) {
    const [address, bits] = item.trim().split("/");
    const type = family(address ?? "");
    if (!type) continue;
    const prefix = Number(bits);
    if (bits === undefined) allowed.addAddress(address, type);
    else if (Number.isInteger(prefix)) allowed.addSubnet(address, prefix, type);
  }
  return (address) => {
    if (!address) return false;
    const peer = plain(address);
    const type = family(peer);
    return type !== null && allowed.check(peer, type);
  };
}

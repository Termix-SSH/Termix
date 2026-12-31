import { apiToken } from "./fields.js";
import { labelsToTags, listOf, paged, stateOf } from "./http.js";
import type { Provider } from "./types.js";

interface Server {
  id: number;
  name: string;
  status: string;
  public_net?: {
    ipv4?: { ip?: string } | null;
    /** A whole /64 network, not an address. */
    ipv6?: { ip?: string } | null;
  };
  private_net?: Array<{ ip?: string }>;
  location?: { name?: string };
  /** Where the location was before July 2026. */
  datacenter?: { location?: { name?: string } } | null;
  labels?: Record<string, string>;
}

interface Page {
  servers?: Server[];
  meta?: { pagination?: { next_page?: number | null } };
}

/** Hetzner's images give a server the first address of its IPv6 network. */
function firstIpv6(network: string | undefined): string | null {
  return network?.endsWith("::/64") ? `${network.slice(0, -5)}::1` : null;
}

/** IPv6 only when the server has no IPv4 at all, public or private. */
function publicAddress(server: Server): string | null {
  const ipv4 = server.public_net?.ipv4?.ip;
  if (ipv4 || server.private_net?.[0]?.ip) return ipv4 ?? null;
  return firstIpv6(server.public_net?.ipv6?.ip);
}

export const hetzner: Provider = {
  id: "hetzner",
  defaultUser: "root",
  fields: [apiToken("hetzner")],
  async list({ values, call }) {
    const headers = { authorization: `Bearer ${values.token}` };
    const servers = await paged<Server, number>(async (page) => {
      const answer = await call(
        `https://api.hetzner.cloud/v1/servers?per_page=50&page=${page ?? 1}`,
        { headers },
      );
      const body = answer.json<Page>();
      return {
        items: listOf(body.servers),
        next: body.meta?.pagination?.next_page,
      };
    });
    return {
      instances: servers.map((server) => ({
        id: String(server.id),
        name: server.name,
        publicIp: publicAddress(server),
        privateIp: server.private_net?.[0]?.ip ?? null,
        region:
          server.location?.name ?? server.datacenter?.location?.name ?? "",
        state: stateOf(server.status, "running", "off"),
        tags: labelsToTags(server.labels),
      })),
    };
  },
};

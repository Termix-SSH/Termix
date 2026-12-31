import { apiToken } from "./fields.js";
import { listOf, paged, sameOrigin, stateOf } from "./http.js";
import type { Provider } from "./types.js";

interface Droplet {
  id: number;
  name: string;
  status: string;
  tags?: string[];
  region?: { slug?: string };
  networks?: { v4?: Array<{ ip_address: string; type: string }> };
}

interface Page {
  droplets?: Droplet[];
  links?: { pages?: { next?: string } };
}

const FIRST = "https://api.digitalocean.com/v2/droplets?per_page=200";

export const digitalocean: Provider = {
  id: "digitalocean",
  defaultUser: "root",
  fields: [apiToken("digitalocean")],
  async list({ values, call }) {
    const headers = { authorization: `Bearer ${values.token}` };
    const droplets = await paged<Droplet>(async (next) => {
      const body = (await call(next ?? FIRST, { headers })).json<Page>();
      return {
        items: listOf(body.droplets),
        next: sameOrigin(body.links?.pages?.next, FIRST),
      };
    });
    return {
      instances: droplets.map((droplet) => {
        const address = (type: string) =>
          droplet.networks?.v4?.find((net) => net.type === type)?.ip_address ??
          null;
        return {
          id: String(droplet.id),
          name: droplet.name,
          publicIp: address("public"),
          privateIp: address("private"),
          region: droplet.region?.slug ?? "",
          state: stateOf(droplet.status, "active", "off"),
          tags: droplet.tags,
        };
      }),
    };
  },
};

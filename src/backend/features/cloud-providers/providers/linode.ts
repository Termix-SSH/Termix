import { apiToken } from "./fields.js";
import { isPrivateIpv4, listOf, paged, stateOf } from "./http.js";
import type { Provider } from "./types.js";

interface Linode {
  id: number;
  label: string;
  status: string;
  region?: string;
  tags?: string[];
  ipv4?: string[];
}

interface Page {
  data?: Linode[];
  page: number;
  pages: number;
}

export const linode: Provider = {
  id: "linode",
  defaultUser: "root",
  fields: [apiToken("linode")],
  async list({ values, call }) {
    const headers = { authorization: `Bearer ${values.token}` };
    const found = await paged<Linode, number>(async (page) => {
      const answer = await call(
        `https://api.linode.com/v4/linode/instances?page_size=500&page=${page ?? 1}`,
        { headers },
      );
      const body = answer.json<Page>();
      return {
        items: listOf(body.data),
        next: body.page < body.pages ? body.page + 1 : null,
      };
    });
    return {
      instances: found.map((instance) => {
        const addresses = instance.ipv4 ?? [];
        return {
          id: String(instance.id),
          name: instance.label,
          publicIp: addresses.find((ip) => !isPrivateIpv4(ip)) ?? null,
          privateIp: addresses.find(isPrivateIpv4) ?? null,
          region: instance.region ?? "",
          state: stateOf(instance.status, "running", "offline"),
          tags: instance.tags,
        };
      }),
    };
  },
};

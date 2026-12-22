import { apiToken } from "./fields.js";
import { listOf, paged, stateOf } from "./http.js";
import type { Provider } from "./types.js";

interface VultrInstance {
  id: string;
  label?: string;
  hostname?: string;
  os?: string;
  main_ip?: string;
  internal_ip?: string;
  power_status?: string;
  region?: string;
  tags?: string[];
}

interface Page {
  instances?: VultrInstance[];
  meta?: { links?: { next?: string } };
}

const BASE = "https://api.vultr.com/v2/instances?per_page=500";

/** Vultr writes 0.0.0.0 until there is one. */
const address = (ip?: string) => (!ip || ip === "0.0.0.0" ? null : ip);

export const vultr: Provider = {
  id: "vultr",
  defaultUser: "root",
  fields: [apiToken("vultr")],
  async list({ values, call }) {
    const headers = { authorization: `Bearer ${values.token}` };
    const found = await paged<VultrInstance>(async (cursor) => {
      const answer = await call(
        cursor ? `${BASE}&cursor=${encodeURIComponent(cursor)}` : BASE,
        { headers },
      );
      const body = answer.json<Page>();
      return { items: listOf(body.instances), next: body.meta?.links?.next };
    });
    return {
      instances: found.map((instance) => ({
        id: instance.id,
        name: instance.label || instance.hostname || instance.id,
        publicIp: address(instance.main_ip),
        privateIp: address(instance.internal_ip),
        region: instance.region ?? "",
        state: stateOf(instance.power_status, "running", "stopped"),
        tags: instance.tags,
        windows: instance.os?.startsWith("Windows") ?? false,
      })),
    };
  },
};

import { field } from "./fields.js";
import { listOf, paged, regionList, stateOf } from "./http.js";
import type { CloudInstance, Provider } from "./types.js";

interface Server {
  id: string;
  name: string;
  state: string;
  tags?: string[];
  public_ip?: { address?: string } | null;
  public_ips?: Array<{ address?: string; family?: string }>;
  private_ip?: string | null;
}

const PAGE = 100;
const ZONES = [
  "fr-par-1",
  "fr-par-2",
  "fr-par-3",
  "nl-ams-1",
  "nl-ams-2",
  "nl-ams-3",
  "pl-waw-1",
  "pl-waw-2",
  "pl-waw-3",
];

export const scaleway: Provider = {
  id: "scaleway",
  defaultUser: "root",
  fields: [
    field("secretKey", { kind: "secret", required: true, hint: "scaleway" }),
    field("zones", { placeholder: "fr-par-1, nl-ams-1", hint: "zones" }),
  ],
  async list({ values, call }) {
    const headers = { "x-auth-token": values.secretKey };
    const chosen = regionList(values.zones);
    const instances: CloudInstance[] = [];
    for (const zone of chosen.length > 0 ? chosen : ZONES) {
      const servers = await paged<Server, number>(async (next) => {
        const page = next ?? 1;
        const answer = await call(
          `https://api.scaleway.com/instance/v1/zones/${zone}/servers?per_page=${PAGE}&page=${page}`,
          { headers },
        );
        const items = listOf(answer.json<{ servers?: Server[] }>().servers);
        return { items, next: items.length < PAGE ? null : page + 1 };
      });
      for (const server of servers) {
        const v4 = server.public_ips?.find((ip) => ip.family !== "inet6");
        instances.push({
          id: server.id,
          name: server.name,
          publicIp: server.public_ip?.address ?? v4?.address ?? null,
          privateIp: server.private_ip ?? null,
          region: zone,
          state: stateOf(server.state, "running", "stopped"),
          tags: server.tags,
        });
      }
    }
    return { instances };
  },
};

import { eachOf } from "../../../hosts/sources/each-of.js";
import { field } from "./fields.js";
import { listOf, stateOf } from "./http.js";
import type { Provider } from "./types.js";

/** Every server is one more request, so a long pick list has no addresses. */
export const MAX_QUICK_DETAILS = 50;
const AT_ONCE = 5;

interface Row {
  uuid: string;
  title?: string;
  hostname?: string;
  state?: string;
  zone?: string;
  tags?: { tag?: string[] };
}

interface Address {
  access: string;
  address: string;
  family: string;
}

interface Detail {
  server?: { ip_addresses?: { ip_address?: Address[] } };
}

const SERVERS = "https://api.upcloud.com/1.3/server";

export const upcloud: Provider = {
  id: "upcloud",
  defaultUser: "root",
  fields: [
    field("username", { required: true, hint: "upcloud" }),
    field("password", { kind: "secret", required: true }),
  ],
  async list(input) {
    const { values, call, quick } = input;
    const login = Buffer.from(`${values.username}:${values.password}`);
    const headers = { authorization: `Basic ${login.toString("base64")}` };
    const answer = await call(SERVERS, { headers });
    const rows = listOf(
      answer.json<{ servers?: { server?: Row[] } }>().servers?.server,
    );
    // The list has no addresses, so each server is read once.
    const addresses: Address[][] = rows.map(() => []);
    if (!quick || rows.length <= MAX_QUICK_DETAILS) {
      await eachOf(rows, AT_ONCE, input, async (row, index) => {
        const detail = await call(
          `${SERVERS}/${encodeURIComponent(row.uuid)}`,
          { headers },
        );
        addresses[index] = (
          detail.json<Detail>().server?.ip_addresses?.ip_address ?? []
        ).filter((ip) => ip.family === "IPv4");
      });
    }
    return {
      instances: rows.map((row, index) => {
        const address = (access: string) =>
          addresses[index].find((ip) => ip.access === access)?.address ?? null;
        return {
          id: row.uuid,
          name: row.title || row.hostname || row.uuid,
          publicIp: address("public"),
          privateIp: address("private"),
          region: row.zone ?? "",
          state: stateOf(row.state, "started", "stopped"),
          tags: row.tags?.tag,
        };
      }),
    };
  },
};

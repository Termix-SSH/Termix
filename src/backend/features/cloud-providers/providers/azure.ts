import { azureTokenRequest } from "../../../network/cloud-sign-in.js";
import { field } from "./fields.js";
import {
  cloudError,
  labelsToTags,
  listOf,
  paged,
  sameOrigin,
  stateOf,
  type Call,
} from "./http.js";
import type { CloudInstance, Provider } from "./types.js";

const ARM = "https://management.azure.com";

interface Vm {
  id: string;
  name: string;
  location?: string;
  tags?: Record<string, string>;
  properties?: {
    osProfile?: { adminUsername?: string };
    storageProfile?: { osDisk?: { osType?: string } };
    networkProfile?: { networkInterfaces?: Array<{ id: string }> };
  };
}

interface Nic {
  id: string;
  properties?: {
    ipConfigurations?: Array<{
      properties?: {
        privateIPAddress?: string;
        publicIPAddress?: { id?: string };
      };
    }>;
  };
}

interface PublicIp {
  id: string;
  properties?: { ipAddress?: string };
}

interface StatusRow {
  id: string;
  properties?: { instanceView?: { statuses?: Array<{ code?: string }> } };
}

/** By id, which Azure writes in a different case from one list to the next. */
const byId = <T extends { id: string }>(rows: T[]) =>
  new Map(rows.map((row) => [row.id.toLowerCase(), row]));

async function signIn(
  call: Call,
  values: Record<string, string>,
): Promise<Record<string, string>> {
  let request: ReturnType<typeof azureTokenRequest>;
  try {
    request = azureTokenRequest({
      tenantId: values.tenantId,
      clientId: values.clientId,
      clientSecret: values.clientSecret,
      scope: `${ARM}/.default`,
    });
  } catch {
    throw cloudError("badTenant");
  }
  const { url, ...init } = request;
  const token = (await call(url, init)).json<{ access_token?: string }>();
  if (!token.access_token) throw cloudError("badAnswer");
  return { authorization: `Bearer ${token.access_token}` };
}

/** The first public and private address across the VM's network cards. */
function addressesOf(
  vm: Vm,
  nics: Map<string, Nic>,
  ips: Map<string, PublicIp>,
): { publicIp: string | null; privateIp: string | null } {
  const configs = (
    vm.properties?.networkProfile?.networkInterfaces ?? []
  ).flatMap(
    (ref) => nics.get(ref.id.toLowerCase())?.properties?.ipConfigurations ?? [],
  );
  const publicIps = configs.map((config) => {
    const id = config.properties?.publicIPAddress?.id?.toLowerCase();
    return id ? ips.get(id)?.properties?.ipAddress : undefined;
  });
  return {
    publicIp: publicIps.find(Boolean) ?? null,
    privateIp:
      configs
        .map((config) => config.properties?.privateIPAddress)
        .find(Boolean) ?? null,
  };
}

function powerOf(status: StatusRow | undefined): CloudInstance["state"] {
  const power = status?.properties?.instanceView?.statuses
    ?.map((entry) => entry.code ?? "")
    .find((code) => code.startsWith("PowerState/"));
  return stateOf(
    power,
    "PowerState/running",
    "PowerState/deallocated",
    "PowerState/stopped",
  );
}

function toInstance(
  vm: Vm,
  nics: Map<string, Nic>,
  ips: Map<string, PublicIp>,
  status: StatusRow | undefined,
): CloudInstance {
  return {
    id: vm.id.toLowerCase(),
    name: vm.name,
    ...addressesOf(vm, nics, ips),
    region: vm.location ?? "",
    state: powerOf(status),
    tags: labelsToTags(vm.tags),
    user: vm.properties?.osProfile?.adminUsername,
    windows: vm.properties?.storageProfile?.osDisk?.osType === "Windows",
  };
}

export const azure: Provider = {
  id: "azure",
  defaultUser: "azureuser",
  fields: [
    field("tenantId", { required: true, hint: "azure" }),
    field("clientId", { required: true }),
    field("clientSecret", { kind: "secret", required: true }),
    field("subscriptionId", { required: true }),
  ],
  async list({ values, call }) {
    const headers = await signIn(call, values);
    const listAll = <T>(path: string) => {
      const first = `${ARM}/subscriptions/${encodeURIComponent(values.subscriptionId)}/providers/${path}`;
      return paged<T>(async (next) => {
        const answer = await call(next ?? first, { headers });
        const body = answer.json<{ value?: T[]; nextLink?: string }>();
        return {
          items: listOf(body.value),
          next: sameOrigin(body.nextLink, first),
        };
      });
    };
    const vmList = "Microsoft.Compute/virtualMachines?api-version=2024-07-01";
    const [vms, nics, ips, statuses] = await Promise.all([
      listAll<Vm>(vmList),
      listAll<Nic>(
        "Microsoft.Network/networkInterfaces?api-version=2024-05-01",
      ),
      listAll<PublicIp>(
        "Microsoft.Network/publicIPAddresses?api-version=2024-05-01",
      ),
      listAll<StatusRow>(`${vmList}&statusOnly=true`),
    ]);
    const nicById = byId(nics);
    const ipById = byId(ips);
    const statusById = byId(statuses);
    return {
      instances: vms.map((vm) =>
        toInstance(vm, nicById, ipById, statusById.get(vm.id.toLowerCase())),
      ),
    };
  },
};

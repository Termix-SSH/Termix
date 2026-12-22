/** Each cloud as a host source. The shared engine does the importing. */

import { createHash } from "node:crypto";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import type {
  ListInput,
  SourceMachine,
  SourceMachines,
  SourceType,
} from "../../hosts/sources/types.js";
import { field } from "./providers/fields.js";
import { createCall } from "./providers/http.js";
import type { CloudInstance, Provider } from "./providers/types.js";

export const GONE_TAG = "cloud:missing";
const USER_TAG = /^termix-user[:=](.+)$/i;
/** What a machine's id may be at most in the links table. */
const MAX_ID = 255;

/** An Azure id with long names does not fit, so it goes in as its hash. */
export function machineId(instanceId: string): string {
  return instanceId.length <= MAX_ID
    ? instanceId
    : `sha256:${createHash("sha256").update(instanceId).digest("hex")}`;
}

/**
 * One address, not all of them: many networks use the same private ones, so
 * a second one could match a host that has nothing to do with this machine.
 */
function addressOf(
  instance: CloudInstance,
  preference: string,
  known: boolean,
): string | null {
  if (preference === "private") return instance.privateIp;
  if (preference === "public" || instance.publicIp) return instance.publicIp;
  // Some clouds take the public address back while a machine is off. Its host
  // keeps the one it has instead of moving to the private one and back.
  return known && instance.state !== "running" ? null : instance.privateIp;
}

function toMachine(
  provider: Provider,
  instance: CloudInstance,
  input: Pick<ListInput, "config" | "known">,
): SourceMachine {
  const id = machineId(instance.id);
  const address = addressOf(
    instance,
    String(input.config.address || "public-first"),
    input.known.has(id),
  );
  const user = instance.tags
    ?.map((tag) => USER_TAG.exec(tag)?.[1].trim())
    .find(Boolean);
  return {
    id,
    name: instance.name,
    addresses: address ? [address] : [],
    system: instance.windows ? "windows" : null,
    state: instance.state === "other" ? null : instance.state,
    tags: [
      `cloud:${provider.id}`,
      ...(instance.region ? [`cloud:${instance.region}`] : []),
    ],
    ...(instance.region ? { parent: { name: instance.region } } : {}),
    username: user || instance.user || null,
  };
}

async function list(
  ctx: Pick<PluginContext, "fetch">,
  provider: Provider,
  input: ListInput,
): Promise<SourceMachines> {
  const values = Object.fromEntries(
    Object.entries({ ...input.config, ...input.secrets }).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const { instances, account } = await provider.list({
    values,
    call: createCall(ctx.fetch, input.signal),
    quick: input.quick,
    signal: input.signal,
    onProgress: input.onProgress,
  });
  return {
    machines: instances.map((instance) => toMachine(provider, instance, input)),
    // Two keys of one account list the same machines. Only AWS has ids that
    // another account can have too.
    scope: account === undefined ? provider.id : account,
  };
}

export function cloudSource(
  ctx: Pick<PluginContext, "fetch" | "hosts">,
  provider: Provider,
): SourceType {
  return {
    id: provider.id,
    featureId: "cloud-providers",
    nameKey: `features.cloud-providers.providers.${provider.id}`,
    permission: "cloud-providers.manage",
    goneTag: GONE_TAG,
    defaultUsername: provider.defaultUser,
    hosts: ctx.hosts,
    fields: [
      ...provider.fields,
      field("address", {
        kind: "select",
        default: "public-first",
        advanced: true,
        options: ["public-first", "public", "private"].map((value) => ({
          value,
          labelKey: `features.cloud-providers.addresses.${value}`,
        })),
      }),
    ],
    list: (input) => list(ctx, provider, input),
  };
}

import { createSign } from "node:crypto";
import { eachOf } from "../../../hosts/sources/each-of.js";
import { field } from "./fields.js";
import {
  cloudError,
  labelsToTags,
  listOf,
  paged,
  regionList,
  splitList,
  stateOf,
} from "./http.js";
import type { CloudInstance, Provider, ProviderInput } from "./types.js";

/** Every server is one more request, so a long pick list has no addresses. */
export const MAX_QUICK_DETAILS = 50;
const AT_ONCE = 5;

interface OciInstance {
  id: string;
  displayName?: string;
  lifecycleState?: string;
  freeformTags?: Record<string, string>;
}

interface Attachment {
  instanceId: string;
  vnicId?: string;
  lifecycleState?: string;
}

interface Vnic {
  publicIp?: string | null;
  privateIp?: string | null;
  isPrimary?: boolean;
}

export interface OciSignInput {
  url: string;
  tenancyId: string;
  userId: string;
  fingerprint: string;
  privateKey: string;
  date?: Date;
}

/** Oracle Cloud request signing, for a GET without a body. */
export function signOci(input: OciSignInput): Record<string, string> {
  const url = new URL(input.url);
  const date = (input.date ?? new Date()).toUTCString();
  const signature = createSign("RSA-SHA256")
    .update(
      [
        `(request-target): get ${url.pathname}${url.search}`,
        `host: ${url.host}`,
        `date: ${date}`,
      ].join("\n"),
    )
    .sign(input.privateKey, "base64");
  const keyId = `${input.tenancyId}/${input.userId}/${input.fingerprint}`;
  return {
    date,
    host: url.host,
    authorization: `Signature version="1",keyId="${keyId}",algorithm="rsa-sha256",headers="(request-target) host date",signature="${signature}"`,
  };
}

async function get({ values, call }: ProviderInput, url: string) {
  let headers: Record<string, string>;
  try {
    headers = signOci({
      url,
      tenancyId: values.tenancyId,
      userId: values.userId,
      fingerprint: values.fingerprint,
      privateKey: values.privateKey,
    });
  } catch {
    throw cloudError("badPrivateKey");
  }
  return call(url, { headers });
}

const listPages = <T>(input: ProviderInput, base: string) =>
  paged<T>(async (page) => {
    const answer = await get(
      input,
      page ? `${base}&page=${encodeURIComponent(page)}` : base,
    );
    return {
      items: listOf(answer.json<T[]>()),
      next: answer.headers.get("opc-next-page"),
    };
  });

/** The network card the server was made with, else its first one. */
async function mainVnic(
  input: ProviderInput,
  host: string,
  vnicIds: string[],
): Promise<Vnic | null> {
  let first: Vnic | null = null;
  for (const id of vnicIds) {
    const answer = await get(input, `${host}/vnics/${encodeURIComponent(id)}`);
    const vnic = answer.json<Vnic>();
    if (vnic.isPrimary) return vnic;
    first ??= vnic;
  }
  return first;
}

async function listCompartment(
  input: ProviderInput,
  region: string,
  compartment: string,
): Promise<CloudInstance[]> {
  const host = `https://iaas.${region}.oraclecloud.com/20160918`;
  const query = `compartmentId=${encodeURIComponent(compartment)}&limit=100`;
  const found = (
    await listPages<OciInstance>(input, `${host}/instances?${query}`)
  ).filter(
    ({ lifecycleState }) =>
      lifecycleState !== "TERMINATED" && lifecycleState !== "TERMINATING",
  );
  const vnics: Array<Vnic | null> = [];
  if (found.length > 0 && (!input.quick || found.length <= MAX_QUICK_DETAILS)) {
    const cards = new Map<string, string[]>();
    for (const card of await listPages<Attachment>(
      input,
      `${host}/vnicAttachments?${query}`,
    )) {
      if (!card.vnicId || card.lifecycleState !== "ATTACHED") continue;
      cards.set(card.instanceId, [
        ...(cards.get(card.instanceId) ?? []),
        card.vnicId,
      ]);
    }
    await eachOf(found, AT_ONCE, input, async (instance, index) => {
      vnics[index] = await mainVnic(input, host, cards.get(instance.id) ?? []);
    });
  }
  return found.map((instance, index) => ({
    id: instance.id,
    name: instance.displayName || instance.id,
    publicIp: vnics[index]?.publicIp ?? null,
    privateIp: vnics[index]?.privateIp ?? null,
    region,
    state: stateOf(instance.lifecycleState, "RUNNING", "STOPPED"),
    tags: labelsToTags(instance.freeformTags),
  }));
}

export const oracle: Provider = {
  id: "oracle",
  defaultUser: "opc",
  fields: [
    field("tenancyId", {
      required: true,
      placeholder: "ocid1.tenancy.oc1..",
      hint: "oracle",
    }),
    field("userId", { required: true, placeholder: "ocid1.user.oc1.." }),
    field("fingerprint", { required: true }),
    field("privateKey", {
      kind: "secret",
      multiline: true,
      required: true,
      hint: "privateKey",
    }),
    field("regions", { required: true, placeholder: "us-ashburn-1" }),
    field("compartments", {
      placeholder: "ocid1.compartment.oc1..",
      hint: "compartments",
    }),
  ],
  async list(input) {
    const compartments = splitList(input.values.compartments);
    if (compartments.length === 0) compartments.push(input.values.tenancyId);
    const instances: CloudInstance[] = [];
    for (const region of regionList(input.values.regions)) {
      for (const compartment of compartments) {
        instances.push(...(await listCompartment(input, region, compartment)));
      }
    }
    return { instances };
  },
};

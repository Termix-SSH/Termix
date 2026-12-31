/** Made up cloud answers. No test talks to a real cloud. */

import { generateKeyPairSync } from "node:crypto";
import { vi } from "vitest";
import type {
  PluginFetch,
  PluginFetchInit,
} from "../../../plugins/sdk/backend.js";
import { createCall } from "../../../features/cloud-providers/providers/http.js";
import { PROVIDERS } from "../../../features/cloud-providers/providers/index.js";
import type { ProviderInput } from "../../../features/cloud-providers/providers/types.js";

export type Handler = (
  url: URL,
  init: PluginFetchInit,
) => Response | undefined | void;

export const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers });
export const text = (body: string) => new Response(body, { status: 200 });
export const status = (code: number, body = "") =>
  new Response(body, { status: code });

/** A fetch that answers from the first handler that knows the call. */
export function fakeFetch(...handlers: Handler[]) {
  const calls: Array<{ url: string; init: PluginFetchInit }> = [];
  const fetch = vi.fn(async (url: string, init: PluginFetchInit = {}) => {
    calls.push({ url, init });
    for (const handler of handlers) {
      const response = handler(new URL(url), init);
      if (response) return response;
    }
    return status(404, `no fake for ${url}`);
  });
  return Object.assign(fetch as unknown as PluginFetch, { calls });
}

export const provider = (id: string) =>
  PROVIDERS.find((entry) => entry.id === id)!;

export function list(
  id: string,
  values: Record<string, string>,
  fetch: PluginFetch,
  extra: Partial<ProviderInput> = {},
) {
  return provider(id).list({
    values,
    call: createCall(fetch, extra.signal),
    quick: false,
    ...extra,
  });
}

export const keyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = keyPair.privateKey
  .export({ type: "pkcs8", format: "pem" })
  .toString();

/** Keys that every provider's form would take. */
export const KEYS: Record<string, Record<string, string>> = {
  aws: {
    accessKeyId: "AK",
    secretAccessKey: "SK-hidden",
    regions: "us-east-1",
    service: "ec2",
  },
  azure: {
    tenantId: "tenant",
    clientId: "client",
    clientSecret: "hidden",
    subscriptionId: "sub",
  },
  gcp: {
    serviceAccount: JSON.stringify({
      client_email: "svc@p.iam.gserviceaccount.com",
      private_key: pem,
      project_id: "proj",
      token_uri: "https://elsewhere.example/token",
    }),
  },
  digitalocean: { token: "hidden" },
  hetzner: { token: "hidden" },
  linode: { token: "hidden" },
  vultr: { token: "hidden" },
  oracle: {
    tenancyId: "ocid1.tenancy.x",
    userId: "ocid1.user.x",
    fingerprint: "aa:bb",
    privateKey: pem,
    regions: "us-ashburn-1",
  },
  scaleway: { secretKey: "hidden", zones: "fr-par-1" },
  upcloud: { username: "u", password: "hidden" },
};

/** Answers the sign in of Azure and Google. */
export const tokens: Handler = (url) =>
  ["login.microsoftonline.com", "oauth2.googleapis.com"].includes(url.host)
    ? json({ access_token: "tok" })
    : undefined;

export const ec2Answer = (instances: string, next = "") =>
  text(
    `<?xml version="1.0"?><DescribeInstancesResponse><reservationSet>${
      instances &&
      `<item><ownerId>1234</ownerId><instancesSet>${instances}</instancesSet></item>`
    }</reservationSet>${next}</DescribeInstancesResponse>`,
  );

export const ec2Instance = (
  id: string,
  state: string,
  extra = "",
) => `<item><instanceId>${id}</instanceId>
  <instanceState><name>${state}</name></instanceState>
  <privateIpAddress>10.0.0.4</privateIpAddress>${extra}
  <tagSet>
    <item><key>Name</key><value>web &#38; ${id}</value></item>
    <item><key>aws:cloudformation:stack</key><value>x</value></item>
    <item><key>termix-user</key><value>ubuntu</value></item>
    <item><key>flag</key><value/></item>
  </tagSet></item>`;

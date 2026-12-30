import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import { azureTokenRequest } from "../../../network/cloud-sign-in.js";
import {
  credentialFields,
  matchesSearch,
  pickItem,
  PickPathError,
  referenceParts,
  requestJson,
  trimBase,
  type PickItem,
  type ProviderSource,
  type SecretProvider,
} from "./types.js";

/**
 * Azure Key Vault with an app registration (client credentials). The
 * source URL is the vault, like https://my-vault.vault.azure.net.
 * azkv://<secret name>[/<version>]
 */
export interface AzureReference {
  name: string;
  version: string;
}

const API = "api-version=7.4";
const NAME = /^[0-9A-Za-z-]{1,127}$/;
const VERSION = /^[0-9A-Za-z]{1,64}$/;
const MAX_LISTED = 100;
const MAX_PAGES = 100;

export function parseAzureReference(raw: string): AzureReference | null {
  const parts = referenceParts(raw, "azkv");
  if (!parts || parts.length > 2) return null;
  const [name, version = ""] = parts;
  if (!NAME.test(name) || (version && !VERSION.test(version))) return null;
  return { name, version };
}

/** Each Azure cloud has its own vault address, and tokens are for that one. */
export function azureVaultScope(baseUrl: string): string {
  const host = new URL(baseUrl).hostname.toLowerCase();
  const cloud = ["vault.azure.cn", "vault.usgovcloudapi.net"].find((name) =>
    host.endsWith(`.${name}`),
  );
  return `https://${cloud ?? "vault.azure.net"}/.default`;
}

async function signIn(
  fetch: PluginFetch,
  source: ProviderSource,
): Promise<Record<string, string>> {
  const { tenantId, clientId, clientSecret, authority } = credentialFields(
    source.credential,
  );
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error("Azure needs a tenant id, client id and client secret");
  }
  const { url, ...request } = azureTokenRequest({
    tenantId,
    clientId,
    clientSecret,
    authority,
    scope: azureVaultScope(source.baseUrl),
  });
  const result = await requestJson<{ access_token?: string }>(
    fetch,
    source,
    url,
    { ...request, label: "Azure sign in" },
  );
  if (!result.access_token) throw new Error("Azure sign in gave no token");
  return { Authorization: `Bearer ${result.access_token}` };
}

interface SecretPage {
  value?: Array<{ id?: string }>;
  nextLink?: string | null;
}

/** The next page, only when it is this vault's own secret list. */
function nextPage(list: string, link: string | null | undefined) {
  if (!link || !URL.canParse(link)) return null;
  const here = new URL(list);
  const next = new URL(link);
  return next.origin === here.origin &&
    next.pathname.replace(/(?<!\/)\/+$/, "") === here.pathname
    ? next.toString()
    : null;
}

export const azureKeyVaultProvider: SecretProvider<AzureReference> = {
  kind: "azure-key-vault",
  scheme: "azkv",
  needsCredential: true,
  parseReference: parseAzureReference,
  async resolve(fetch, source, { name, version }) {
    const headers = await signIn(fetch, source);
    const label = `Azure secret "${name}"`;
    const result = await requestJson<{ value?: string }>(
      fetch,
      source,
      `${trimBase(source.baseUrl)}/secrets/${name}${version ? `/${version}` : ""}?${API}`,
      { headers, label },
    );
    if (typeof result.value !== "string") {
      throw new Error(`${label} has no value`);
    }
    return result.value;
  },
  async listItems(fetch, source, { path, search }) {
    if (path) throw new PickPathError();
    const headers = await signIn(fetch, source);
    const list = `${trimBase(source.baseUrl)}/secrets`;
    const items: PickItem[] = [];
    let url: string | null = `${list}?maxresults=25&${API}`;
    for (
      let page = 0;
      url && page < MAX_PAGES && items.length <= MAX_LISTED;
      page++
    ) {
      const answer: SecretPage = await requestJson<SecretPage>(
        fetch,
        source,
        url,
        { headers, label: "Azure secret list" },
      );
      for (const secret of answer.value ?? []) {
        const name = secret.id?.split("/").pop() ?? "";
        if (!NAME.test(name) || !matchesSearch(name, search)) continue;
        items.push(
          pickItem({
            id: name,
            name,
            type: "item",
            path: name,
            reference: `azkv://${name}`,
          }),
        );
      }
      url = nextPage(list, answer.nextLink);
    }
    return items;
  },
  async test(fetch, source) {
    const headers = await signIn(fetch, source);
    await requestJson(
      fetch,
      source,
      `${trimBase(source.baseUrl)}/secrets?maxresults=1&${API}`,
      { headers, label: "Azure secret list" },
    );
    return "Signed in and the vault answered";
  },
};

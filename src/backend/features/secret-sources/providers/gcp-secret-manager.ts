import crypto from "node:crypto";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";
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
 * Google Cloud Secret Manager with a service account key. The source URL is
 * the API, https://secretmanager.googleapis.com.
 * gcpsm://<project>/<secret>[/<version>]
 */
export interface GcpReference {
  project: string;
  secret: string;
  version: string;
}

// An old project id can start with a domain, as in example.com:project.
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,254}$/;
const NAME = /^[A-Za-z0-9_-]{1,255}$/;
const DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token";
const MAX_LISTED = 100;
const MAX_PAGES = 50;

export function parseGcpReference(raw: string): GcpReference | null {
  const parts = referenceParts(raw, "gcpsm");
  if (!parts || parts.length < 2 || parts.length > 3) return null;
  const [project, secret, version = "latest"] = parts;
  return PROJECT.test(project) && NAME.test(secret) && NAME.test(version)
    ? { project, secret, version }
    : null;
}

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

/** The key file is the credential itself. An API client may have wrapped it. */
function serviceAccount(source: ProviderSource): ServiceAccount {
  const { serviceAccountJson } = credentialFields(source.credential);
  const account = credentialFields(serviceAccountJson ?? source.credential);
  if (Object.keys(account).length === 0) {
    throw new Error(
      "The service account key must be the JSON file from Google",
    );
  }
  if (!account.client_email || !account.private_key) {
    throw new Error(
      "The service account key has no client_email or private_key",
    );
  }
  return account as unknown as ServiceAccount;
}

const b64url = (data: Buffer | string) =>
  Buffer.from(data).toString("base64url");

/** A signed JWT asking for a cloud-platform token. */
function assertion(account: ServiceAccount, tokenUri: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: tokenUri,
      iat,
      exp: iat + 3600,
    }),
  );
  let signature: Buffer;
  try {
    signature = crypto
      .createSign("RSA-SHA256")
      .update(`${header}.${claims}`)
      .sign(account.private_key);
  } catch {
    throw new Error("The service account's private_key could not be used");
  }
  return `${header}.${claims}.${b64url(signature)}`;
}

async function signIn(
  fetch: PluginFetch,
  source: ProviderSource,
  account: ServiceAccount,
): Promise<Record<string, string>> {
  const tokenUri = account.token_uri || DEFAULT_TOKEN_URI;
  if (!tokenUri.startsWith("https://")) {
    throw new Error("The service account token_uri must be https");
  }
  const result = await requestJson<{ access_token?: string }>(
    fetch,
    source,
    tokenUri,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: assertion(account, tokenUri),
      }).toString(),
      label: "Google sign in",
    },
  );
  if (!result.access_token) throw new Error("Google sign in gave no token");
  return { Authorization: `Bearer ${result.access_token}` };
}

export const gcpSecretManagerProvider: SecretProvider<GcpReference> = {
  kind: "gcp-secret-manager",
  scheme: "gcpsm",
  needsCredential: true,
  parseReference: parseGcpReference,
  async resolve(fetch, source, { project, secret, version }) {
    const headers = await signIn(fetch, source, serviceAccount(source));
    const label = `Google secret "${secret}"`;
    const result = await requestJson<{ payload?: { data?: string } }>(
      fetch,
      source,
      `${trimBase(source.baseUrl)}/v1/projects/${project}/secrets/${secret}/versions/${version}:access`,
      { headers, label },
    );
    if (typeof result.payload?.data !== "string") {
      throw new Error(`${label} has no value`);
    }
    return Buffer.from(result.payload.data, "base64").toString("utf8");
  },
  /** The secrets of the project the service account belongs to. */
  async listItems(fetch, source, { path, search }) {
    if (path) throw new PickPathError();
    const account = serviceAccount(source);
    const project = account.project_id ?? "";
    if (!PROJECT.test(project)) {
      throw new Error("The service account key has no project_id");
    }
    const headers = await signIn(fetch, source, account);
    const items: PickItem[] = [];
    let pageToken = "";
    for (let page = 0; page < MAX_PAGES && items.length <= MAX_LISTED; page++) {
      const query = new URLSearchParams({ pageSize: "100" });
      if (pageToken) query.set("pageToken", pageToken);
      const answer = await requestJson<{
        secrets?: Array<{ name?: string }>;
        nextPageToken?: string;
      }>(
        fetch,
        source,
        `${trimBase(source.baseUrl)}/v1/projects/${project}/secrets?${query}`,
        { headers, label: "Google secret list" },
      );
      for (const secret of answer.secrets ?? []) {
        const name = secret.name?.split("/").pop() ?? "";
        if (!NAME.test(name) || !matchesSearch(name, search)) continue;
        items.push(
          pickItem({
            id: name,
            name,
            type: "item",
            folder: project,
            path: name,
            reference: `gcpsm://${project}/${name}`,
          }),
        );
      }
      pageToken = answer.nextPageToken ?? "";
      if (!pageToken) break;
    }
    return items;
  },
  async test(fetch, source) {
    const account = serviceAccount(source);
    await signIn(fetch, source, account);
    return `Signed in as ${account.client_email}`;
  },
};

import crypto from "node:crypto";
import type { PluginFetch } from "../../../plugins/sdk/backend.js";
import {
  ANSWER_TIMEOUT_MS,
  FETCH_TIMEOUT_MS,
  credentialFields,
  matchesSearch,
  pickItem,
  PickPathError,
  readJson,
  trimBase,
  type PickItem,
  type ProviderSource,
  type SecretProvider,
} from "./types.js";

/**
 * AWS Secrets Manager with an access key. The source URL is the regional
 * endpoint, like https://secretsmanager.eu-west-1.amazonaws.com.
 * aws-sm://<secret name or ARN>[#json-key]
 */
export interface AwsReference {
  secretId: string;
  /** A key in a JSON secret. Empty gives the whole string. */
  key: string;
}

const PREFIX = "aws-sm://";
const MAX_LISTED = 100;
const MAX_PAGES = 50;

export function parseAwsReference(raw: string): AwsReference | null {
  const value = raw.trim();
  if (!value.toLowerCase().startsWith(PREFIX)) return null;
  const rest = value.slice(PREFIX.length);
  const hash = rest.indexOf("#");
  const id = hash === -1 ? rest : rest.slice(0, hash);
  const key = hash === -1 ? "" : rest.slice(hash + 1);
  try {
    const secretId = decodeURIComponent(id);
    return secretId ? { secretId, key: decodeURIComponent(key) } : null;
  } catch {
    return null;
  }
}

const sha256 = (data: string) =>
  crypto.createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: crypto.BinaryLike, data: string) =>
  crypto.createHmac("sha256", key).update(data, "utf8").digest();

export interface SignInput {
  method: string;
  url: string;
  region: string;
  service: string;
  headers: Record<string, string>;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}

/** Signature Version 4 headers for one request. */
export function signV4(input: SignInput): Record<string, string> {
  const url = new URL(input.url);
  const now = input.now ?? new Date();
  const amzDate = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
  const date = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...input.headers,
    host: url.host,
    "x-amz-date": amzDate,
    ...(input.sessionToken
      ? { "x-amz-security-token": input.sessionToken }
      : {}),
  };
  const lower = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]),
  );
  const names = Object.keys(lower).sort();
  const canonicalHeaders = names
    .map((name) => `${name}:${lower[name].trim().replace(/\s+/g, " ")}\n`)
    .join("");
  const signedHeaders = names.join(";");
  const query = [...url.searchParams.entries()]
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .sort()
    .join("&");
  const canonicalRequest = [
    input.method,
    url.pathname || "/",
    query,
    canonicalHeaders,
    signedHeaders,
    sha256(input.body),
  ].join("\n");
  const scope = `${date}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join("\n");
  const kDate = hmac(`AWS4${input.secretAccessKey}`, date);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmac(kSigning, stringToSign).toString("hex");
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** The region given, or the one in the endpoint. */
export function regionOf(baseUrl: string, given: string | undefined): string {
  if (given?.trim()) return given.trim();
  const match = /secretsmanager(?:-fips)?\.([a-z0-9-]+)\.amazonaws\.com/i.exec(
    baseUrl,
  );
  return match ? match[1] : "us-east-1";
}

/** The error type AWS names, or nothing when it is not one. */
async function refusal(response: Response): Promise<string> {
  try {
    const { __type } = await readJson<{ __type?: unknown }>(response, "AWS");
    const type = String(__type ?? "")
      .split("#")
      .pop()!;
    return /^[A-Za-z]{1,80}$/.test(type) ? ` ${type}` : "";
  } catch {
    return "";
  }
}

async function call<T>(
  fetch: PluginFetch,
  source: ProviderSource,
  target: string,
  payload: Record<string, unknown>,
  label: string,
): Promise<T> {
  const fields = credentialFields(source.credential);
  if (!fields.accessKeyId || !fields.secretAccessKey) {
    throw new Error("AWS needs an access key id and secret access key");
  }
  const url = `${trimBase(source.baseUrl)}/`;
  const body = JSON.stringify(payload);
  const headers = signV4({
    method: "POST",
    url,
    region: regionOf(source.baseUrl, fields.region),
    service: "secretsmanager",
    headers: {
      "content-type": "application/x-amz-json-1.1",
      "x-amz-target": `secretsmanager.${target}`,
    },
    body,
    accessKeyId: fields.accessKeyId,
    secretAccessKey: fields.secretAccessKey,
    sessionToken: fields.sessionToken,
  });
  const response = await fetch(url, {
    method: "POST",
    headers,
    body,
    timeoutMs: FETCH_TIMEOUT_MS,
    signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    allowPrivateHosts: source.allowedPrivateHosts,
  });
  if (!response.ok) {
    throw new Error(
      `${label} failed: HTTP ${response.status}${await refusal(response)}`,
    );
  }
  return readJson<T>(response, label);
}

async function readSecret(
  fetch: PluginFetch,
  source: ProviderSource,
  secretId: string,
): Promise<string> {
  const label = `AWS secret "${secretId}"`;
  const result = await call<{ SecretString?: string; SecretBinary?: string }>(
    fetch,
    source,
    "GetSecretValue",
    { SecretId: secretId },
    label,
  );
  if (typeof result.SecretString === "string") return result.SecretString;
  if (typeof result.SecretBinary === "string") {
    return Buffer.from(result.SecretBinary, "base64").toString("utf8");
  }
  throw new Error(`${label} has no value`);
}

/** A JSON secret's keys that hold something, or null when it is not one. */
function jsonKeys(value: string): Map<string, string> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return new Map(
    Object.entries(parsed)
      .filter(([, found]) => found !== null)
      .map(([key, found]) => [
        key,
        typeof found === "string" ? found : JSON.stringify(found),
      ]),
  );
}

export const awsSecretsManagerProvider: SecretProvider<AwsReference> = {
  kind: "aws-secrets-manager",
  scheme: "aws-sm",
  needsCredential: true,
  parseReference: parseAwsReference,
  async resolve(fetch, source, { secretId, key }) {
    const value = await readSecret(fetch, source, secretId);
    if (!key) return value;
    const keys = jsonKeys(value);
    if (!keys) {
      throw new Error(
        `AWS secret "${secretId}" is not JSON, so the key "${key}" was not found`,
      );
    }
    const found = keys.get(key);
    if (found === undefined) {
      throw new Error(`Key "${key}" not found in AWS secret "${secretId}"`);
    }
    return found;
  },
  async listItems(fetch, source, { path, search }) {
    if (path) throw new PickPathError();
    const items: PickItem[] = [];
    let next: string | undefined;
    // Its own name filter only matches the start of a name.
    for (let page = 0; page < MAX_PAGES && items.length <= MAX_LISTED; page++) {
      const answer = await call<{
        SecretList?: Array<{ Name?: string; ARN?: string }>;
        NextToken?: string;
      }>(
        fetch,
        source,
        "ListSecrets",
        { MaxResults: 100, ...(next ? { NextToken: next } : {}) },
        "AWS secret list",
      );
      for (const { Name: name, ARN } of answer.SecretList ?? []) {
        if (!name || !matchesSearch(name, search)) continue;
        items.push(
          pickItem({
            id: ARN ?? name,
            name,
            type: "item",
            path: encodeURIComponent(name),
          }),
        );
      }
      next = answer.NextToken;
      if (!next) break;
    }
    return items;
  },
  /** The whole secret first, then the keys when it is JSON. */
  async listFields(fetch, source, item) {
    const ref = parseAwsReference(`${PREFIX}${item}`);
    if (!ref || ref.key) throw new PickPathError();
    const keys = jsonKeys(await readSecret(fetch, source, ref.secretId));
    // Slashes stay readable, as in the references people type.
    const base = `${PREFIX}${encodeURIComponent(ref.secretId).replace(/%2F/g, "/")}`;
    return [
      { name: ref.secretId, reference: base },
      ...[...(keys?.keys() ?? [])]
        .filter((key) => key !== "")
        .map((key) => ({
          name: key,
          reference: `${base}#${encodeURIComponent(key)}`,
        })),
    ];
  },
  async test(fetch, source) {
    const result = await call<{ SecretList?: unknown[] }>(
      fetch,
      source,
      "ListSecrets",
      { MaxResults: 1 },
      "AWS sign in",
    );
    return `Signed in, ${result.SecretList?.length ? "secrets found" : "no secrets yet"}`;
  },
};

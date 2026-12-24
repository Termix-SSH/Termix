/** Signing in to AWS, Azure and Google Cloud, for every feature that does. */

import crypto from "node:crypto";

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

/** One POST that answers with `access_token`. */
export interface TokenRequest {
  url: string;
  method: "POST";
  headers: Record<string, string>;
  body: string;
}

function tokenRequest(url: string, form: Record<string, string>): TokenRequest {
  return {
    url,
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
  };
}

/** Client credentials of an Azure app registration. */
export function azureTokenRequest(input: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  scope: string;
  authority?: string;
}): TokenRequest {
  const { tenantId } = input;
  if (!/^[0-9A-Za-z.-]+$/.test(tenantId) || /^\.\.?$/.test(tenantId)) {
    throw new Error("The Azure tenant id is not valid");
  }
  // Other clouds can name their own sign in address.
  const authority = (
    input.authority || "https://login.microsoftonline.com"
  ).replace(/(?<!\/)\/+$/, "");
  return tokenRequest(`${authority}/${tenantId}/oauth2/v2.0/token`, {
    grant_type: "client_credentials",
    client_id: input.clientId,
    client_secret: input.clientSecret,
    scope: input.scope,
  });
}

const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";

const b64url = (data: Buffer | string) =>
  Buffer.from(data).toString("base64url");

/** A signed JWT of a Google service account, traded for a token. */
export function googleTokenRequest(input: {
  clientEmail: string;
  privateKey: string;
  scope: string;
  tokenUri?: string;
}): TokenRequest {
  const tokenUri = input.tokenUri || GOOGLE_TOKEN_URI;
  const iat = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: input.clientEmail,
      scope: input.scope,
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
      .sign(input.privateKey);
  } catch {
    throw new Error("The service account's private_key could not be used");
  }
  return tokenRequest(tokenUri, {
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: `${header}.${claims}.${b64url(signature)}`,
  });
}

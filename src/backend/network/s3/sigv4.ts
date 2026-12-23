/** AWS Signature Version 4 for S3 requests. */
import { createHash, createHmac } from "node:crypto";

export interface SignInput {
  method: string;
  url: string;
  region: string;
  headers?: Record<string, string>;
  /** Hex sha256 of the body */
  payloadHash: string;
  accessKeyId: string;
  secretAccessKey: string;
  now?: Date;
}

export const sha256Hex = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

const hmac = (key: Buffer | string, value: string) =>
  createHmac("sha256", key).update(value, "utf8").digest();

/** Strict URI encoding, as AWS wants it. */
export function encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** A key as a path: each segment encoded once, slashes kept. */
export function encodePath(value: string): string {
  return value.split("/").map(encode).join("/");
}

function canonicalQuery(search: URLSearchParams): string {
  return [...search.entries()]
    .map(([k, v]) => [encode(k), encode(v)] as const)
    .sort((a, b) =>
      a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1,
    )
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
}

/** The headers to send, with the authorization added. */
export function signS3(input: SignInput): Record<string, string> {
  const url = new URL(input.url);
  const amzDate = (input.now ?? new Date())
    .toISOString()
    .replace(/[:-]|\.\d{3}/g, "");
  const day = amzDate.slice(0, 8);
  const headers: Record<string, string> = {
    ...input.headers,
    host: url.host,
    "x-amz-date": amzDate,
    "x-amz-content-sha256": input.payloadHash,
  };

  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    lower[k.toLowerCase()] = String(v).trim().replace(/\s+/g, " ");
  }
  const names = Object.keys(lower).sort();
  const canonical = [
    input.method.toUpperCase(),
    url.pathname || "/",
    canonicalQuery(url.searchParams),
    names.map((n) => `${n}:${lower[n]}\n`).join(""),
    names.join(";"),
    input.payloadHash,
  ].join("\n");
  const scope = `${day}/${input.region}/s3/aws4_request`;
  const toSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256Hex(canonical),
  ].join("\n");
  const key = hmac(
    hmac(
      hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region),
      "s3",
    ),
    "aws4_request",
  );
  const signature = createHmac("sha256", key)
    .update(toSign, "utf8")
    .digest("hex");
  return {
    ...headers,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
  };
}

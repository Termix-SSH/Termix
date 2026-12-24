/**
 * A small S3 client for backups: AWS, MinIO, Garage and other compatible
 * stores, through the outbound guard.
 */
import { readTextLimited } from "../../utils/read-limited.js";
import { open, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { safeOutboundFetch } from "../safe-outbound-fetch.js";
import { encode, encodePath, sha256Hex, signS3 } from "./sigv4.js";
import { all, childText, escapeXml, parseXml } from "./xml.js";

export interface S3Settings {
  endpoint: string;
  region: string;
  /** bucket in the path instead of the host name */
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** PEM to trust, for a private certificate */
  ca?: string;
}

export type S3Problem =
  | "keys"
  | "noBucket"
  | "notFound"
  | "privateAddress"
  | "blockedAddress"
  | "certificate"
  | "clock"
  | "unreachable"
  | "refused";

export class S3Error extends Error {
  constructor(
    readonly problem: S3Problem,
    readonly status: number,
    readonly code: string,
  ) {
    super(`S3 request failed: ${code}`);
    this.name = "S3Error";
  }
}

export interface S3Object {
  key: string;
  size: number;
  modifiedAt: string | null;
}

const PART_SIZE = 8 * 1024 * 1024;
const MAX_PARTS = 9000;
const ANSWER_LIMIT = 4 * 1024 * 1024;
const ATTEMPTS = 3;

type Fetch = typeof safeOutboundFetch;

interface Request {
  key?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: Buffer;
  signal?: AbortSignal;
  /** Safe to send twice */
  retry?: boolean;
}

export class S3Client {
  constructor(
    private readonly settings: S3Settings,
    readonly bucket: string,
    /** Private addresses the admin allows, as host names or IP addresses */
    private readonly privateHosts: readonly string[] = [],
    private readonly fetchFn: Fetch = safeOutboundFetch,
    private readonly retryMs = 1000,
  ) {}

  url(key?: string, query: Record<string, string> = {}): string {
    const base = new URL(this.settings.endpoint);
    let host = base.host;
    let path = base.pathname.replace(/(?<!\/)\/+$/, "");
    if (this.pathStyle(base)) path += `/${encodePath(this.bucket)}`;
    else host = `${this.bucket}.${base.host}`;
    if (key !== undefined) path += `/${encodePath(key)}`;
    else if (!this.pathStyle(base)) path += "/";
    const search = Object.entries(query)
      .map(([k, v]) => `${encode(k)}=${encode(v)}`)
      .join("&");
    return `${base.protocol}//${host}${path || "/"}${search ? `?${search}` : ""}`;
  }

  private pathStyle(base: URL): boolean {
    return this.settings.pathStyle || isIP(bare(base.hostname)) !== 0;
  }

  /** Every name of the endpoint is allowed when the admin allowed it. */
  private allowed(): string[] {
    const host = bare(new URL(this.settings.endpoint).hostname).toLowerCase();
    const listed = this.privateHosts.some(
      (entry) => entry.trim().toLowerCase() === host,
    );
    return listed ? [host, `${this.bucket}.${host}`.toLowerCase()] : [];
  }

  private async send(method: string, request: Request): Promise<Response> {
    const url = this.url(request.key, request.query);
    const payloadHash = sha256Hex(request.body ?? Buffer.alloc(0));
    const attempts = request.retry ? ATTEMPTS : 1;
    for (let attempt = 1; ; attempt++) {
      request.signal?.throwIfAborted();
      const headers = signS3({
        method,
        url,
        region: this.settings.region,
        headers: {
          ...request.headers,
          ...(this.settings.sessionToken
            ? { "x-amz-security-token": this.settings.sessionToken }
            : {}),
        },
        payloadHash,
        accessKeyId: this.settings.accessKeyId,
        secretAccessKey: this.settings.secretAccessKey,
      });
      delete headers.host;
      let failure: S3Error;
      try {
        const response = await this.fetchFn(
          url,
          {
            method,
            headers,
            body: request.body as never,
            signal: request.signal,
          },
          this.allowed(),
          this.settings.ca ? { ca: this.settings.ca } : {},
        );
        if (response.status < 300) return response;
        failure = await answerError(response);
      } catch (error) {
        request.signal?.throwIfAborted();
        failure = networkError(error);
      }
      const passing =
        failure.problem === "unreachable" || failure.status >= 500;
      if (!passing || attempt >= attempts) throw failure;
      await new Promise((resolve) =>
        setTimeout(resolve, this.retryMs * attempt),
      );
    }
  }

  private async text(response: Response): Promise<string> {
    return readTextLimited(response, ANSWER_LIMIT);
  }

  /** Objects under a prefix, at most `limit`. */
  async list(prefix: string, limit = 10_000): Promise<S3Object[]> {
    const objects: S3Object[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = {
        "list-type": "2",
        "max-keys": String(Math.min(1000, limit - objects.length)),
      };
      if (prefix) query.prefix = prefix;
      if (token) query["continuation-token"] = token;
      const response = await this.send("GET", { query, retry: true });
      const root = parseXml(await this.text(response));
      if (root.name !== "ListBucketResult") {
        throw new S3Error("refused", response.status, "BadAnswer");
      }
      for (const node of all(root, "Contents")) {
        objects.push({
          key: childText(node, "Key") ?? "",
          size: Number(childText(node, "Size") ?? 0),
          modifiedAt: childText(node, "LastModified") ?? null,
        });
      }
      token =
        childText(root, "IsTruncated") === "true"
          ? childText(root, "NextContinuationToken")
          : undefined;
    } while (token && objects.length < limit);
    return objects;
  }

  async size(key: string): Promise<number> {
    const response = await this.send("HEAD", { key, retry: true });
    return Number(response.headers.get("content-length") ?? -1);
  }

  async getText(key: string, maxBytes: number): Promise<string> {
    const response = await this.send("GET", { key, retry: true });
    return readTextLimited(response, maxBytes);
  }

  async put(key: string, body: Buffer, signal?: AbortSignal): Promise<void> {
    await this.send("PUT", {
      key,
      body,
      signal,
      retry: true,
      headers: { "content-type": "application/octet-stream" },
    });
  }

  async remove(key: string): Promise<void> {
    await this.send("DELETE", { key, retry: true });
  }

  /** Uploads a file from disk, in parts when it is large. */
  async uploadFile(
    key: string,
    path: string,
    options: {
      signal?: AbortSignal;
      partSize?: number;
      onProgress?: (bytes: number) => void;
    } = {},
  ): Promise<void> {
    const { signal, onProgress } = options;
    const { size } = await stat(path);
    const partSize = Math.max(
      options.partSize ?? PART_SIZE,
      Math.ceil(size / MAX_PARTS),
    );
    const file = await open(path, "r");
    const read = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      let done = 0;
      while (done < length) {
        const { bytesRead } = await file.read(
          buffer,
          done,
          length - done,
          position + done,
        );
        if (bytesRead === 0) throw new Error("The file got shorter");
        done += bytesRead;
      }
      return buffer;
    };
    try {
      if (size <= partSize) {
        await this.put(key, await read(0, size), signal);
        onProgress?.(size);
        return;
      }
      const uploadId = await this.startUpload(key, signal);
      try {
        const parts: string[] = [];
        for (let position = 0; position < size; position += partSize) {
          const body = await read(
            position,
            Math.min(partSize, size - position),
          );
          const response = await this.send("PUT", {
            key,
            body,
            signal,
            retry: true,
            query: { partNumber: String(parts.length + 1), uploadId },
          });
          parts.push(response.headers.get("etag") ?? "");
          onProgress?.(position + body.length);
        }
        await this.finishUpload(key, uploadId, parts);
      } catch (error) {
        await this.send("DELETE", { key, query: { uploadId } }).catch(
          () => undefined,
        );
        throw error;
      }
    } finally {
      await file.close();
    }
  }

  private async startUpload(
    key: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = await this.send("POST", {
      key,
      signal,
      query: { uploads: "" },
      headers: { "content-type": "application/octet-stream" },
    });
    const id = childText(parseXml(await this.text(response)), "UploadId");
    if (!id) throw new S3Error("refused", response.status, "BadAnswer");
    return id;
  }

  private async finishUpload(key: string, uploadId: string, etags: string[]) {
    const body = `<CompleteMultipartUpload>${etags
      .map(
        (etag, index) =>
          `<Part><PartNumber>${index + 1}</PartNumber><ETag>${escapeXml(etag)}</ETag></Part>`,
      )
      .join("")}</CompleteMultipartUpload>`;
    const response = await this.send("POST", {
      key,
      query: { uploadId },
      body: Buffer.from(body),
      headers: { "content-type": "application/xml" },
    });
    // S3 can answer 200 with an error in the body
    const root = parseXml(await this.text(response));
    if (root.name === "Error") {
      throw new S3Error(
        "refused",
        502,
        safeCode(childText(root, "Code")) ?? "UploadFailed",
      );
    }
  }
}

const bare = (hostname: string) => hostname.replace(/^\[|\]$/g, "");

/** Error codes go into logs and screens, so only plain ones pass. */
const safeCode = (code: string | undefined) =>
  code && /^[A-Za-z0-9]{1,64}$/.test(code) ? code : undefined;

async function answerError(response: Response): Promise<S3Error> {
  const { status } = response;
  let code = `Http${status}`;
  try {
    const text = await readTextLimited(response, 64 * 1024);
    if (text.includes("<Error")) {
      code = safeCode(childText(parseXml(text), "Code")) ?? code;
    }
  } catch {
    // The status says enough
  }
  const problem: S3Problem =
    code === "NoSuchBucket"
      ? "noBucket"
      : code === "RequestTimeTooSkewed"
        ? "clock"
        : status === 401 || status === 403
          ? "keys"
          : status === 404
            ? "notFound"
            : "refused";
  return new S3Error(problem, status, code);
}

function networkError(error: unknown): S3Error {
  const parts: string[] = [];
  for (let at: unknown = error; at instanceof Error; at = at.cause) {
    parts.push(at.message, String((at as NodeJS.ErrnoException).code ?? ""));
  }
  const text = parts.join(" ");
  if (text.includes("Private destinations")) {
    return new S3Error("privateAddress", 0, "PrivateAddress");
  }
  if (/metadata addresses|destination is not allowed/.test(text)) {
    return new S3Error("blockedAddress", 0, "BlockedAddress");
  }
  if (/certificate|CERT_|SELF_SIGNED|ERR_TLS/i.test(text)) {
    return new S3Error("certificate", 0, "Certificate");
  }
  return new S3Error("unreachable", 0, "Unreachable");
}

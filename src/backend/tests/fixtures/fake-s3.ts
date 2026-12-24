/** A small S3 server in memory, for one bucket with path style addresses. */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { signS3 } from "../../network/s3/sigv4.js";

export const FAKE_KEYS = {
  accessKeyId: "test-access",
  secretAccessKey: "test-secret-for-the-fake",
};

const body = (request: IncomingMessage) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });

const amzTime = (stamp: string) =>
  new Date(
    stamp.replace(
      /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
      "$1-$2-$3T$4:$5:$6Z",
    ),
  );

export async function startFakeS3(bucket = "backups") {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, Map<number, Buffer>>();
  const requests: string[] = [];
  /** Answers these many requests with a 500 first */
  const state = { fail: 0 };

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    const data = await body(request);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    const answer = (status: number, text = "", headers = {}) => {
      response.writeHead(status, headers);
      response.end(text);
    };
    const error = (status: number, code: string) =>
      answer(status, `<Error><Code>${code}</Code></Error>`);

    if (state.fail > 0) {
      state.fail -= 1;
      return error(500, "InternalError");
    }
    // The same signature has to come out of what arrived
    const sent = String(request.headers.authorization ?? "");
    const signed = sent.match(/SignedHeaders=([^,]+)/)?.[1].split(";") ?? [];
    const expected = signS3({
      method: request.method ?? "GET",
      url: url.toString(),
      region: "us-east-1",
      headers: Object.fromEntries(
        signed
          .filter(
            (name) =>
              !["host", "x-amz-date", "x-amz-content-sha256"].includes(name),
          )
          .map((name) => [name, String(request.headers[name])]),
      ),
      payloadHash: createHash("sha256").update(data).digest("hex"),
      ...FAKE_KEYS,
      now: amzTime(String(request.headers["x-amz-date"])),
    }).authorization;
    if (sent !== expected) return error(403, "SignatureDoesNotMatch");

    const [, name, ...rest] = url.pathname.split("/");
    if (name !== bucket) return error(404, "NoSuchBucket");
    const key = decodeURIComponent(rest.join("/"));
    const uploadId = url.searchParams.get("uploadId");

    if (request.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const max = Number(url.searchParams.get("max-keys") ?? 1000);
      const from = url.searchParams.get("continuation-token") ?? "";
      const keys = [...objects.keys()]
        .filter((k) => k.startsWith(prefix) && k > from)
        .sort();
      const page = keys.slice(0, max);
      const more = keys.length > page.length;
      return answer(
        200,
        `<ListBucketResult><IsTruncated>${more}</IsTruncated>${
          more
            ? `<NextContinuationToken>${page.at(-1)}</NextContinuationToken>`
            : ""
        }${page
          .map(
            (k) =>
              `<Contents><Key>${k.replace(/&/g, "&amp;")}</Key><Size>${objects.get(k)!.length}</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents>`,
          )
          .join("")}</ListBucketResult>`,
      );
    }
    if (request.method === "POST" && url.searchParams.has("uploads")) {
      const id = `upload-${uploads.size + 1}`;
      uploads.set(id, new Map());
      return answer(
        200,
        `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
      );
    }
    if (request.method === "PUT" && uploadId) {
      const number = Number(url.searchParams.get("partNumber"));
      uploads.get(uploadId)?.set(number, data);
      return answer(200, "", { etag: `"part-${number}"` });
    }
    if (request.method === "POST" && uploadId) {
      const parts = uploads.get(uploadId);
      if (!parts) return error(404, "NoSuchUpload");
      objects.set(
        key,
        Buffer.concat(
          [...parts.entries()].sort((a, b) => a[0] - b[0]).map((p) => p[1]),
        ),
      );
      uploads.delete(uploadId);
      return answer(200, "<CompleteMultipartUploadResult/>");
    }
    if (request.method === "PUT") {
      objects.set(key, data);
      return answer(200);
    }
    if (request.method === "DELETE") {
      if (uploadId) uploads.delete(uploadId);
      else objects.delete(key);
      return answer(204);
    }
    const object = objects.get(key);
    if (!object) return error(404, "NoSuchKey");
    if (request.method === "HEAD") {
      return answer(200, "", { "content-length": String(object.length) });
    }
    response.writeHead(200, { "content-length": String(object.length) });
    response.end(object);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${port}`,
    bucket,
    objects,
    uploads,
    requests,
    state,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

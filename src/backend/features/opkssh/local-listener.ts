import type { IncomingHttpHeaders } from "node:http";
import type { Readable } from "node:stream";

const TIMEOUT_MS = 10_000;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const MAX_BYTES = 5 * 1024 * 1024;

// These belong to the browser's own connection. Compression goes too, since
// the pages are rewritten as text.
const DROPPED_HEADERS = [
  "accept-encoding",
  "connection",
  "content-length",
  "expect",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
];

export interface LocalResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** One request to OPKSSH's own web server on this machine. Follows nothing. */
export async function fetchLocal(
  url: string,
  options: {
    method?: string;
    headers: Record<string, string | string[]>;
    body?: Readable;
  },
): Promise<LocalResponse> {
  const target = new URL(url);
  if (
    target.protocol !== "http:" ||
    target.username ||
    target.password ||
    !LOCAL_HOSTS.has(target.hostname)
  ) {
    throw new Error("Not an address of OPKSSH on this machine");
  }
  const { Agent, request } = await import("undici");
  const headers = { ...options.headers };
  for (const name of DROPPED_HEADERS) delete headers[name];
  // Its own agent, so a proxy set for outside traffic is never used.
  const dispatcher = new Agent();
  try {
    const response = await request(url, {
      dispatcher,
      method: (options.method ?? "GET") as "GET",
      headers,
      body: options.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error("OPKSSH answered with too much");
      chunks.push(chunk);
    }
    return {
      status: response.statusCode,
      headers: response.headers,
      body: Buffer.concat(chunks),
    };
  } finally {
    await dispatcher.destroy().catch(() => {});
  }
}

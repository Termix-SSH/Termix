// The Docker Engine API, spoken over `system dial-stdio` on the host. It is
// the only way to make a container again with every setting it had.
import { shellQuote } from "../../hosts/scripts/index.js";
import { containerCommand, prepareExec, type DockerCli } from "./docker-cli.js";
import type { DockerSession } from "./sessions.js";

const TIMEOUT_MS = 5 * 60_000;
const MAX_REPLY_BYTES = 8 * 1024 * 1024;

export interface ApiReply {
  status: number;
  body: unknown;
}

/**
 * The script that connects stdin and stdout to the engine. Podman has no
 * daemon, so it serves its API on a private socket for this one call.
 */
export function dialScript(cli: DockerCli): string {
  if (cli.runtime !== "podman") {
    return containerCommand(cli, "system dial-stdio");
  }
  const url = '"unix://$d/s.sock"';
  return [
    "d=$(mktemp -d) || exit 1",
    `${containerCommand(cli, `system service --time=60 ${url}`)} >/dev/null 2>&1 &`,
    "p=$!",
    `trap 'kill $p 2>/dev/null; rm -rf "$d"' EXIT`,
    "i=0",
    `while [ ! -S "$d/s.sock" ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done`,
    containerCommand(cli, `--url ${url} system dial-stdio`),
  ].join("\n");
}

function dechunk(data: Buffer): Buffer | null {
  const parts: Buffer[] = [];
  let at = 0;
  for (;;) {
    const end = data.indexOf("\r\n", at);
    if (end < 0) return null;
    const size = parseInt(data.subarray(at, end).toString(), 16);
    if (!Number.isFinite(size)) return null;
    if (size === 0) return Buffer.concat(parts);
    const next = end + 2 + size;
    if (data.length < next + 2) return null;
    parts.push(data.subarray(end + 2, next));
    at = next + 2;
  }
}

/** The reply once all of it has arrived, else null. */
export function parseReply(data: Buffer): ApiReply | null {
  const split = data.indexOf("\r\n\r\n");
  if (split < 0) return null;
  const head = data.subarray(0, split).toString();
  const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(head)?.[1]);
  if (!status) return null;
  let body: Buffer | null = data.subarray(split + 4);
  if (status === 204 || status === 304) return { status, body: null };
  if (/^transfer-encoding:\s*chunked/im.test(head)) {
    body = dechunk(body);
  } else {
    const length = /^content-length:\s*(\d+)/im.exec(head)?.[1];
    if (length === undefined || body.length < Number(length)) return null;
    body = body.subarray(0, Number(length));
  }
  if (body === null) return null;
  const text = body.toString("utf8").trim();
  try {
    return { status, body: text ? JSON.parse(text) : null };
  } catch {
    return { status, body: text };
  }
}

export function requestText(
  method: string,
  path: string,
  body?: unknown,
): string {
  const payload = body === undefined ? "" : JSON.stringify(body);
  const type = payload ? "Content-Type: application/json\r\n" : "";
  return `${method} ${path} HTTP/1.1\r\nHost: docker\r\n${type}Content-Length: ${Buffer.byteLength(payload)}\r\n\r\n${payload}`;
}

/** One API request. Stdin stays open until the engine has answered. */
export function engineRequest(
  session: Pick<DockerSession, "client" | "cli">,
  method: string,
  path: string,
  body?: unknown,
): Promise<ApiReply> {
  return new Promise((resolve, reject) => {
    let run: ReturnType<typeof prepareExec>;
    try {
      run = prepareExec(session.cli, dialScript(session.cli));
    } catch (error) {
      return reject(error);
    }
    session.client.exec(`sh -c ${shellQuote(run.command)}`, (err, stream) => {
      if (err) return reject(err);
      const chunks: Buffer[] = [];
      let size = 0;
      let errors = "";
      let settled = false;
      const finish = (reply: ApiReply | null, reason?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        stream.end();
        if (reply) resolve(reply);
        else
          reject(
            new Error(
              errors.trim() || reason || "The container engine did not answer",
            ),
          );
      };
      const timer = setTimeout(() => {
        finish(null, "The container engine took too long");
        stream.close();
      }, TIMEOUT_MS);
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_REPLY_BYTES) return finish(null, "Reply too large");
        chunks.push(chunk);
        const reply = parseReply(Buffer.concat(chunks));
        if (reply) finish(reply);
      });
      stream.stderr.on("data", (chunk: Buffer) => {
        errors += chunk.toString();
      });
      stream.on("close", () => finish(parseReply(Buffer.concat(chunks))));
      stream.on("error", (error: Error) => finish(null, error.message));
      if (run.stdin) stream.write(run.stdin);
      stream.write(requestText(method, path, body));
    });
  });
}

/** A request that must work. Docker answers errors with a `message`. */
export async function engineCall(
  session: Pick<DockerSession, "client" | "cli">,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> {
  const reply = await engineRequest(session, method, path, body);
  // 304 is "already stopped" or "already started".
  if (reply.status < 300 || reply.status === 304) return reply.body;
  const message = (reply.body as { message?: unknown } | null)?.message;
  throw Object.assign(
    new Error(
      typeof message === "string" ? message : `Engine error ${reply.status}`,
    ),
    { apiStatus: reply.status },
  );
}

import http from "node:http";
import https from "node:https";
import { Transform, type Readable, type Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import { LIMITS, tooManyEntries } from "./limits.js";

export interface WebdavSettings {
  port: number;
  https: boolean;
  /** Where the WebDAV root is on the server, like /remote.php/dav/files/me. */
  basePath: string;
  allowSelfSigned: boolean;
  /** The typed name, sent for TLS and Host while dialing the checked address. */
  serverName?: string;
}

export interface DavEntry {
  /** The path below the WebDAV root, starting with /. */
  path: string;
  isDirectory: boolean;
  size: number | undefined;
  modified: Date | null;
}

const TIMEOUT_MS = 30_000;
/** More of an answer nobody reads than this drops the connection. */
const MAX_IGNORED_BYTES = 64 * 1024;

/** "/a b/c" -> "/a%20b/c", one segment at a time. */
export function encodePath(path: string): string {
  return path
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export interface DavClient {
  request(
    method: string,
    path: string,
    options?: {
      headers?: Record<string, string>;
      body?: string | Readable;
      sink?: Writable;
      /** Bytes to drop when the server sent the whole file, not the range. */
      skip?: number;
      /** Gets the text of a listing as it comes in. */
      onText?: (text: string) => void;
      /** How long the server may be quiet. File data has its own watch. */
      timeoutMs?: number;
    },
  ): Promise<{ status: number }>;
  /** The full URL of a path, for the Destination header. */
  url(path: string): string;
  close(): void;
  readonly closed: boolean;
}

export function createDavClient(
  host: string,
  username: string,
  password: string,
  settings: WebdavSettings,
): DavClient {
  const lib = settings.https ? https : http;
  // A quick connect dials the checked address under the typed name, so a
  // second lookup can not point somewhere else.
  const pinned = settings.serverName
    ? {
        lookup: ((_name: string, options: unknown, done: unknown) => {
          const family = host.includes(":") ? 6 : 4;
          const callback = (typeof options === "function" ? options : done) as (
            ...args: unknown[]
          ) => void;
          if ((options as { all?: boolean } | null)?.all)
            callback(null, [{ address: host, family }]);
          else callback(null, host, family);
        }) as never,
      }
    : {};
  const agent = new lib.Agent({
    keepAlive: true,
    // Room for a listing while files are on their way.
    maxSockets: 8,
    ...pinned,
    ...(settings.https
      ? { rejectUnauthorized: !settings.allowSelfSigned }
      : {}),
  });
  const auth = username
    ? `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`
    : undefined;
  let closed = false;
  const name = settings.serverName ?? host;
  const hostname =
    name.includes(":") && !name.startsWith("[") ? `[${name}]` : name;
  const origin = `${settings.https ? "https" : "http"}://${hostname}:${settings.port}`;

  return {
    get closed() {
      return closed;
    },
    close() {
      closed = true;
      agent.destroy();
    },
    url: (path) => new URL(origin + settings.basePath + encodePath(path)).href,
    request(method, path, options = {}) {
      return new Promise((resolve, reject) => {
        const url = new URL(origin + settings.basePath + encodePath(path));
        const timeout = options.timeoutMs ?? TIMEOUT_MS;
        let moving = false;
        const req = lib.request(
          url,
          {
            method,
            agent,
            timeout,
            headers: {
              ...(auth ? { Authorization: auth } : {}),
              ...options.headers,
            },
          },
          (res) => {
            const status = res.statusCode ?? 0;
            if (options.sink && status >= 200 && status < 300) {
              moving = true;
              const skip = status === 200 ? (options.skip ?? 0) : 0;
              (skip > 0
                ? pipeline(res, skipBytes(skip), options.sink)
                : pipeline(res, options.sink)
              ).then(() => resolve({ status }), reject);
              return;
            }
            const onText = status === 207 ? options.onText : undefined;
            const limit = onText ? LIMITS.listingBytes : MAX_IGNORED_BYTES;
            const decoder = new StringDecoder("utf8");
            let bytes = 0;
            res.on("data", (chunk: Buffer) => {
              bytes += chunk.length;
              try {
                if (bytes > limit) throw tooManyEntries();
                onText?.(decoder.write(chunk));
              } catch (error) {
                if (onText) reject(error);
                else resolve({ status });
                res.destroy();
              }
            });
            res.on("end", () => resolve({ status }));
            res.on("error", reject);
          },
        );
        req.on("timeout", () => {
          // A paused or slow browser holds file data up, not the server.
          if (moving) req.socket?.setTimeout(timeout);
          else req.destroy(new Error("The WebDAV server took too long"));
        });
        req.on("error", reject);
        const body = options.body;
        if (body === undefined) req.end();
        else if (typeof body === "string") req.end(body);
        else {
          req.once("socket", (socket) => {
            if (!socket.connecting) moving = true;
            else socket.once("connect", () => (moving = true));
          });
          pipeline(body, req).catch(reject);
        }
      });
    },
  };
}

/** Drops the first n bytes of a stream. */
function skipBytes(n: number): Transform {
  let left = n;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (left <= 0) return done(null, chunk);
      if (chunk.length <= left) {
        left -= chunk.length;
        return done();
      }
      const rest = chunk.subarray(left);
      left = 0;
      done(null, rest);
    },
  });
}

export function davError(status: number, what: string): Error {
  const reason =
    status === 401
      ? "the login was refused"
      : status === 403
        ? "permission denied"
        : status === 404
          ? "not found"
          : status === 405
            ? "the server does not allow it"
            : status === 409
              ? "the parent folder does not exist"
              : status === 412
                ? "something with that name is already there"
                : status === 507
                  ? "the server is out of space"
                  : `HTTP ${status}`;
  return Object.assign(new Error(`Could not ${what}: ${reason}`), { status });
}

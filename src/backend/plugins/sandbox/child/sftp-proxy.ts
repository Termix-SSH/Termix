/**
 * An SFTP session core holds, as a plugin process sees it: the ssh2 SFTP
 * calls a plugin makes, sent to core. Like ssh2's own SFTPWrapper it is an
 * EventEmitter, since plugins listen for "error" and "close" on it, and it
 * closes when it ends or its connection does.
 */

import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { StreamPort } from "../rpc.js";

type AnyFn = (...args: unknown[]) => unknown;

/** What the proxy needs of the RPC endpoint. */
export interface SftpEndpoint {
  call: (method: string, args: unknown[]) => Promise<unknown>;
  notify: (method: string, args: unknown[]) => void;
  openStream: () => StreamPort;
}

const SFTP_METHODS = [
  "stat",
  "lstat",
  "readFile",
  "writeFile",
  "rename",
  "mkdir",
  "unlink",
  "readdir",
  "rmdir",
  "realpath",
  "chmod",
  "chown",
  "utimes",
  "symlink",
  "readlink",
  "exists",
  "open",
  "close",
  "fstat",
  "opendir",
];

function sftpBufferSlice(buffer: unknown, offset: unknown, length: unknown) {
  if (
    !Buffer.isBuffer(buffer) ||
    typeof offset !== "number" ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof length !== "number" ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > buffer.length - offset
  ) {
    throw new RangeError("Invalid SFTP buffer range");
  }
  return buffer.subarray(offset, offset + length);
}

export function sftpProxy(
  id: string,
  endpoint: SftpEndpoint,
  connection?: EventEmitter,
): EventEmitter & Record<string, AnyFn> {
  const proxy = new EventEmitter() as EventEmitter & Record<string, AnyFn>;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    connection?.off("close", close);
    proxy.emit("close");
  };
  connection?.once("close", close);
  for (const method of SFTP_METHODS) {
    proxy[method] = (...args: unknown[]) => {
      const cb = (
        typeof args[args.length - 1] === "function" ? args.pop() : () => {}
      ) as AnyFn;
      endpoint
        .call("sftp.call", [id, method, args])
        .then((value) =>
          method === "exists" ? cb(value) : cb(undefined, withStats(value)),
        )
        .catch((error) => cb(error));
    };
  }
  proxy.read = (handle, buffer, offset, length, position, callback) => {
    const done = callback as AnyFn;
    const target = sftpBufferSlice(buffer, offset, length);
    void endpoint
      .call("sftp.call", [id, "read", [handle, length, position]])
      .then(
        (value) => {
          if (!Buffer.isBuffer(value) || value.length > target.length) {
            done(new Error("Invalid SFTP read reply"));
            return;
          }
          value.copy(target);
          done(undefined, value.length, buffer, position);
        },
        (error: unknown) => done(error),
      );
  };
  proxy.write = (handle, buffer, offset, length, position, callback) => {
    const done = callback as AnyFn;
    const chunk = Buffer.from(sftpBufferSlice(buffer, offset, length));
    void endpoint
      .call("sftp.call", [id, "write", [handle, chunk, position]])
      .then(
        (value) => done(undefined, value),
        (error: unknown) => done(error),
      );
  };
  proxy.createReadStream = (path: unknown) => {
    const out = new PassThrough();
    endpoint
      .call("sftp.read", [id, String(path)])
      .then((value) => {
        const port = value as StreamPort;
        if (out.destroyed) {
          port.destroy();
          return;
        }
        out.once("close", () => port.destroy());
        port.once("end", () => port.end());
        port.pipe(out);
        port.once("error", (error) => out.destroy(error));
      })
      .catch((error) => out.destroy(error));
    return out;
  };
  proxy.createWriteStream = (path: unknown) => {
    const port = endpoint.openStream();
    const done = endpoint.call("sftp.write", [id, String(path), port]);
    done.then(
      () => port.emit("finish-remote"),
      (error) => port.destroy(error),
    );
    return port;
  };
  proxy.end = () => {
    endpoint.notify("sftp.end", [id]);
    close();
  };
  return proxy;
}

function withStats(value: unknown): unknown {
  if (!value || typeof value !== "object" || Buffer.isBuffer(value))
    return value;
  if (Array.isArray(value)) return value.map(withStats);
  const record = value as Record<string, unknown> & {
    $stats?: { dir: boolean; file: boolean; link: boolean };
  };
  if (record.$stats) {
    const { $stats: flags, ...rest } = record;
    return {
      ...rest,
      isDirectory: () => flags.dir,
      isFile: () => flags.file,
      isSymbolicLink: () => flags.link,
    };
  }
  if (record.attrs) return { ...record, attrs: withStats(record.attrs) };
  return value;
}

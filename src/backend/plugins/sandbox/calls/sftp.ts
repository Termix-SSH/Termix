import { StreamPort } from "../rpc.js";
import {
  type AnyFn,
  type NodeReadable,
  type NodeWritable,
  plainArg,
  pump,
} from "../bridge-values.js";
import { BridgeCore } from "../bridge-core.js";

const SFTP_METHODS = new Set([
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
  "read",
  "write",
]);

const MAX_SFTP_CHUNK_BYTES = 256 * 1024;

export function installSftpCalls(bridge: BridgeCore): void {
  const endpoint = bridge.endpoint;

  endpoint.handle("sftp.call", async ([id, method, args]) => {
    if (!SFTP_METHODS.has(String(method))) {
      throw new Error(`SFTP method ${method} is not available`);
    }
    const sftp = bridge.ref<Record<string, AnyFn>>(id, "sftp");
    let list = (Array.isArray(args) ? args : []).map(plainArg);
    if (method === "read") return readSftpBytes(sftp.read.bind(sftp), list);
    if (method === "write") list = sftpWriteArgs(list);
    const result = await new Promise((resolve, reject) =>
      sftp[String(method)].call(
        sftp,
        ...list,
        (err: unknown, value: unknown) => (err ? reject(err) : resolve(value)),
      ),
    );
    return plainStats(result);
  });
  endpoint.handle("sftp.read", ([id, path]) => {
    const sftp = bridge.ref<{ createReadStream: AnyFn }>(id, "sftp");
    const source = sftp.createReadStream(String(path)) as NodeReadable;
    const port = endpoint.openStream();
    pump(source, port);
    source.on("end", () => port.end());
    source.on("error", (error: Error) => port.destroy(error));
    port.on("close", () => source.destroy?.());
    return port;
  });
  endpoint.handle("sftp.write", ([id, path, port]) => {
    const sftp = bridge.ref<{ createWriteStream: AnyFn }>(id, "sftp");
    const sink = sftp.createWriteStream(String(path)) as NodeWritable;
    const input = port as StreamPort;
    return new Promise((resolve, reject) => {
      input.on("data", (chunk: Buffer) => {
        if (!sink.write(chunk)) {
          input.pause();
          sink.once("drain", () => input.resume());
        }
      });
      input.on("end", () => {
        sink.end();
        if (!input.writableEnded) input.end();
      });
      input.on("error", (error: Error) => {
        sink.destroy?.(error);
        reject(error);
      });
      sink.on("close", () => {
        if (!input.destroyed) input.destroy();
        resolve(true);
      });
      sink.on("error", (error: Error) => {
        if (!input.destroyed) input.destroy(error);
        reject(error);
      });
    });
  });
  endpoint.handle("sftp.end", ([id]) => {
    bridge.ref<{ end: () => void }>(id, "sftp").end();
    bridge.refs.delete(String(id));
    return true;
  });
}

function isSftpOffset(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readSftpBytes(read: AnyFn, [handle, length, position]: unknown[]) {
  if (
    !Buffer.isBuffer(handle) ||
    !isSftpOffset(length) ||
    length > MAX_SFTP_CHUNK_BYTES ||
    !isSftpOffset(position)
  ) {
    throw new Error("Invalid SFTP read range");
  }
  if (length === 0) return Buffer.alloc(0);
  const buffer = Buffer.alloc(length);
  return new Promise<Buffer>((resolve, reject) => {
    read(
      handle,
      buffer,
      0,
      length,
      position,
      (error: unknown, count: number) => {
        if (error) reject(error);
        else resolve(buffer.subarray(0, count));
      },
    );
  });
}

function sftpWriteArgs([handle, buffer, position]: unknown[]) {
  if (
    !Buffer.isBuffer(handle) ||
    !Buffer.isBuffer(buffer) ||
    buffer.length > MAX_SFTP_CHUNK_BYTES ||
    !isSftpOffset(position)
  ) {
    throw new Error("Invalid SFTP write range");
  }
  return [handle, buffer, 0, buffer.length, position];
}

function plainStats(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  if (Buffer.isBuffer(value)) return value;
  if (Array.isArray(value)) return value.map(plainStats);
  const stats = value as Record<string, unknown> & {
    isDirectory?: () => boolean;
    isFile?: () => boolean;
    isSymbolicLink?: () => boolean;
  };
  const plain: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(stats)) {
    if (typeof item === "function") continue;
    plain[key] = key === "attrs" ? plainStats(item) : item;
  }
  if (typeof stats.isDirectory === "function") {
    plain.$stats = {
      dir: stats.isDirectory(),
      file: stats.isFile?.() ?? false,
      link: stats.isSymbolicLink?.() ?? false,
    };
  }
  return plain;
}

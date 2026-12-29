/** Types and small value helpers shared by the bridge and its calls. */
import { HOST_SECRET_FIELDS } from "../ctx-hosts.js";
import type { Router } from "express";
import type { StreamPort } from "./rpc.js";

export type AnyFn = (...args: unknown[]) => unknown;

/** A callback handed to core or a library, which calls it with its own types. */
export type Listener = (...args: never[]) => unknown;

export type CtxObject = Record<string, unknown>;

export class SandboxError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 403,
  ) {
    super(message);
  }
}

const SECRET_FIELDS = new Set<string>(HOST_SECRET_FIELDS);

/** A deep copy with every host secret field removed. */
export function scrubSecrets(value: unknown, depth = 0): unknown {
  if (depth > 16 || value === null || typeof value !== "object") return value;
  if (Buffer.isBuffer(value) || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map((v) => scrubSecrets(v, depth + 1));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_FIELDS.has(key)) continue;
    out[key] =
      typeof item === "function" ? item : scrubSecrets(item, depth + 1);
  }
  return out;
}

export type RefKind =
  "client" | "sftp" | "channel" | "iterator" | "service" | "prepared";

export interface SshClientLike {
  forwardIn: (host: string, port: number, cb: Listener) => void;
  unforwardIn: (host: string, port: number, cb: Listener) => void;
  on: (event: string, fn: Listener) => void;
}

export interface SpecialCtx {
  http: {
    router: (o: unknown) => Router;
    baseUrl: (req: unknown) => string;
  };
  ws: {
    route: (p: string, h: Listener, o: unknown) => void;
    upgrade: (p: string, h: Listener, o: unknown) => void;
  };
  db: {
    define: (d: unknown) => Promise<unknown>;
    client: () => Promise<unknown>;
    refs: () => Promise<Record<string, unknown>>;
  };
  ssh: {
    connect: (
      h: unknown,
      o: unknown,
    ) => Promise<{
      client: unknown;
      host: unknown;
      dispose: () => void;
    }>;
    withConnection: (h: unknown, o: unknown, fn: Listener) => Promise<unknown>;
  };
  rbac: { require: (permission: string) => AnyFn };
  services: { get: (service: string, options: unknown) => object };
  fetch?: (url: string, init?: unknown) => Promise<globalThis.Response>;
  audit: { exportBatches: (filters: unknown) => AsyncGenerator<unknown> };
  log: { error: (message: string, error: unknown) => void };
}

export interface NodeReadable {
  on(e: string, fn: Listener): void;
  off(e: string, fn: Listener): void;
  pause(): void;
  resume(): void;
  destroy?: () => void;
}

export interface NodeWritable {
  write(chunk: Uint8Array): boolean;
  end(): void;
  once(e: string, fn: Listener): void;
  on(e: string, fn: Listener): void;
  destroy?: (error?: Error) => void;
}

export interface NodeChannel extends NodeReadable {
  write(chunk: Uint8Array): boolean;
  end(): void;
  once(event: string, fn: Listener): void;
  stderr: NodeReadable;
}

export function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Arguments to ssh2 methods: data only, never a function from the plugin. */
export function plainArg(value: unknown): unknown {
  return typeof value === "function" ? undefined : value;
}

/** A jump host prompt from the plugin: only its ask function crosses back. */
export function promptOption(value: unknown): { prompt?: { ask: AnyFn } } {
  const prompt = plainObject(value);
  return typeof prompt.ask === "function"
    ? { prompt: { ask: prompt.ask as AnyFn } }
    : {};
}

export function stringRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(plainObject(value))) {
    if (typeof item === "string") out[key] = item;
  }
  return out;
}

/**
 * Moves a port into a writable, at the pace the writable takes it. Settles when
 * the writable says it is done, which a file says with "finish" and an SFTP
 * stream with "close".
 */
export function drainInto(
  input: StreamPort,
  sink: NodeWritable,
  done: "close" | "finish",
): Promise<void> {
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
    sink.on(done, () => {
      if (!input.destroyed) input.destroy();
      resolve();
    });
    sink.on("error", (error: Error) => {
      if (!input.destroyed) input.destroy(error);
      reject(error);
    });
  });
}

/** Moves a readable into a port and pauses it when the other side has no credit. */
export function pump(
  source: NodeReadable,
  port: StreamPort,
  onData?: () => void,
): void {
  let paused = false;
  const resume = () => {
    if (!paused) return;
    paused = false;
    source.resume();
  };
  const write = (chunk: Buffer) => {
    onData?.();
    if (!port.write(chunk)) {
      paused = true;
      source.pause();
      port.once("drain", resume);
    }
  };
  port.once("close", () => {
    source.off("data", write);
    port.off("drain", resume);
    resume();
  });
  source.on("data", write);
}

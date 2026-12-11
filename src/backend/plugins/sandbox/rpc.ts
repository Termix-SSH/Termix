/**
 * One RPC endpoint per side of the core <-> plugin process line. Same file on
 * both sides.
 *
 * Wire messages (all go through process IPC with advanced serialization):
 *   call  { t: "call", id, m, a, k? }   run handler m with args a, token k
 *   fn    { t: "fn", id, f, a, k? }     run a function the other side handed out
 *   ok    { t: "ok", id, v }            result
 *   err   { t: "err", id, e }           error
 *   rel   { t: "rel", f }               the other side dropped function f
 *   s     { t: "s", s, op, d? }         stream frame: data, end, abort, error, credit
 *
 * Functions inside arguments or results cross as { $f: id } and come back as
 * proxies that make "fn" calls. Streams cross as { $s: id }. Every call and
 * function call carries the sender's token, and the receiver decides what it
 * means (core resolves it to an actor, the child just stores it).
 */
import { Duplex } from "node:stream";

export const STREAM_WINDOW = 256 * 1024;

export type Wire =
  | { t: "call"; id: number; m: string; a: unknown[]; k?: string; u?: string }
  | { t: "fn"; id: number; f: string; a: unknown[]; k?: string; u?: string }
  | { t: "ok"; id: number; v: unknown }
  | { t: "err"; id: number; e: WireError }
  | { t: "rel"; f: string }
  | { t: "s"; s: string; op: "d" | "e" | "x" | "a" | "c"; d?: unknown };

export interface WireError {
  message: string;
  name?: string;
  code?: string | number;
  status?: number;
  /** An access-required answer's tab and kind. */
  requestTab?: string;
  requestKind?: string;
}

export interface Transport {
  send: (message: Wire) => void;
  onMessage: (handler: (message: Wire) => void) => void;
}

export type Handler = (args: unknown[], token: string | undefined) => unknown;

export interface EndpointOptions {
  /** "h" for core, "c" for the child; keeps ids apart. */
  side: "h" | "c";
  /** The token to attach to an outgoing call or function call. */
  outboundToken: () => string | undefined;
  /**
   * Runs an incoming call or function call under its token. `userId` is the
   * sender's own note of who that is: only the child reads it, for
   * currentActor(). Core never believes it.
   */
  inbound: <T>(
    token: string | undefined,
    run: () => T,
    userId: string | undefined,
  ) => T;
  /** Core only: who the outgoing token stands for, so the child can show it. */
  outboundActor?: () => string | undefined;
  /** An outgoing call that used this token has finished. */
  settled?: (token: string | undefined) => void;
  /** Replaces a value that cannot cross as is (a Drizzle table). */
  marshalHook?: (value: object) => unknown;
  /** Turns a hooked value back into something local. */
  unmarshalHook?: (record: Record<string, unknown>) => unknown;
  /**
   * Core sets this. Only plain data, functions and streams leave the side:
   * a class instance (a database client, an ssh2 client with its config) is
   * refused instead of walked, so nothing private can ride along inside it.
   */
  strict?: boolean;
  /** Called with a message that could not be read. */
  onBadMessage?: (reason: string) => void;
}

/** Values with a prototype that may still cross in strict mode. */
function isAllowedInstance(value: object): boolean {
  return (
    value instanceof Date ||
    value instanceof Uint8Array ||
    value instanceof ArrayBuffer ||
    value instanceof Error ||
    value instanceof Map ||
    value instanceof Set ||
    value instanceof URL ||
    value instanceof RegExp
  );
}

/** What a signal aborts with when its own reason can't cross. */
function abortError(): Error {
  return new DOMException("This operation was aborted", "AbortError");
}

/**
 * An AbortSignal can't be copied, so a live one crosses as a function the
 * other side calls once to hear about a later abort.
 */
function watchSignal(signal: AbortSignal) {
  return (listener: (reason: unknown) => Promise<unknown>) => {
    const tell = () =>
      void listener(signal.reason)
        .catch(() => listener(abortError()))
        .catch(() => {});
    if (signal.aborted) tell();
    else signal.addEventListener("abort", tell, { once: true });
  };
}

export class SandboxValueError extends Error {
  code = "SANDBOX_VALUE";
}

const MAX_DEPTH = 32;

/** A frame chunk: bytes, or a small object (stream heads, ws message flags). */
export type StreamChunk = Uint8Array | { [key: string]: unknown };

function chunkSize(chunk: StreamChunk): number {
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  const data = (chunk as { d?: unknown }).d;
  if (data instanceof Uint8Array) return data.byteLength;
  if (typeof data === "string") return data.length;
  return 0;
}

type Listener = Parameters<Duplex["on"]>[1];

/**
 * One side of a stream. Object mode so a chunk can carry a flag with it.
 * Writes stop when the other side has not granted credit, which is what
 * makes back pressure reach the real source (a socket or ssh channel).
 */
export class StreamPort extends Duplex {
  credit = STREAM_WINDOW;
  owed = 0;
  endMeta: unknown = undefined;
  private waiting: (() => void) | null = null;
  private remoteEnded = false;
  private remoteAborted = false;

  constructor(
    readonly sid: string,
    private readonly sendFrame: (frame: Wire) => void,
  ) {
    super({ objectMode: true, highWaterMark: 16 });
  }

  // The end can arrive in the same batch as the reply that hands this port
  // over, before its user adds a listener, so a late listener still gets it.
  // once() passes its own wrapper here, which removes itself when called.
  override on(event: string | symbol, listener: Listener) {
    super.on(event, listener);
    if (event === "remote-end" && this.remoteEnded) {
      const meta = this.endMeta;
      queueMicrotask(() => {
        if (this.rawListeners("remote-end").includes(listener)) {
          listener.call(this, meta);
        }
      });
    }
    return this;
  }

  override addListener(event: string | symbol, listener: Listener) {
    return this.on(event, listener);
  }

  _write(
    chunk: StreamChunk,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    const size = chunkSize(chunk);
    const go = () => {
      this.credit -= size;
      this.sendFrame({ t: "s", s: this.sid, op: "d", d: chunk });
      callback();
    };
    // May overshoot the window by one chunk, so a chunk bigger than the
    // window can never stall.
    if (size === 0 || this.credit > 0) {
      go();
      return;
    }
    this.waiting = go;
  }

  _final(callback: (error?: Error | null) => void): void {
    this.sendFrame({ t: "s", s: this.sid, op: "x", d: this.endMeta });
    callback();
    this.maybeClose();
  }

  _read(): void {
    if (this.owed > 0) {
      const amount = this.owed;
      this.owed = 0;
      this.sendFrame({ t: "s", s: this.sid, op: "c", d: amount });
    }
  }

  _destroy(error: Error | null, callback: (error?: Error | null) => void) {
    this.waiting = null;
    if (!this.remoteAborted && error) {
      this.sendFrame({
        t: "s",
        s: this.sid,
        op: "e",
        d: { message: error.message },
      });
    } else if (
      !this.remoteAborted &&
      (!this.writableFinished || !this.remoteEnded)
    ) {
      // A cancelled reader can leave the sender waiting for credit forever.
      this.sendFrame({ t: "s", s: this.sid, op: "a" });
    }
    callback(error);
  }

  /**
   * When both halves have ended and nobody is reading the readable side,
   * Node's Duplex autoDestroy never fires "close" on its own. Destroy on a
   * microtask so synchronous remote-end/data listeners still run first.
   */
  private maybeClose(): void {
    if (!this.remoteEnded || !this.writableEnded || this.destroyed) return;
    queueMicrotask(() => {
      if (
        !this.destroyed &&
        this.remoteEnded &&
        this.writableFinished &&
        this.readableLength === 0 &&
        !this.readableFlowing &&
        this.listenerCount("data") === 0 &&
        this.listenerCount("readable") === 0
      ) {
        this.destroy();
      }
    });
  }

  /** Called by the endpoint for frames from the other side. */
  receive(op: "d" | "e" | "x" | "a" | "c", data: unknown): void {
    if (op === "c") {
      this.credit += data as number;
      if (this.waiting && this.credit > 0) {
        const go = this.waiting;
        this.waiting = null;
        go();
      }
      return;
    }
    if (op === "d") {
      const chunk = asBuffers(data as StreamChunk);
      const size = chunkSize(chunk);
      if (this.push(chunk)) {
        if (size) this.sendFrame({ t: "s", s: this.sid, op: "c", d: size });
      } else {
        this.owed += size;
      }
      return;
    }
    if (op === "x") {
      this.endMeta = data;
      this.remoteEnded = true;
      this.emit("remote-end", data);
      this.push(null);
      this.maybeClose();
      return;
    }
    this.remoteAborted = true;
    this.destroy(
      op === "e"
        ? new Error((data as WireError)?.message ?? "stream failed")
        : undefined,
    );
  }
}

/** Structured clone turns a Buffer into a Uint8Array; turn it back. */
function asBuffers(chunk: StreamChunk): StreamChunk {
  if (chunk instanceof Uint8Array) {
    return Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  const data = (chunk as { d?: unknown }).d;
  if (data instanceof Uint8Array && !Buffer.isBuffer(data)) {
    return {
      ...chunk,
      d: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
    };
  }
  return chunk;
}

export class Endpoint {
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  private readonly handlers = new Map<string, Handler>();
  private readonly localFns = new Map<string, (...a: unknown[]) => unknown>();
  /** The same remote function id always gives the same proxy. */
  private readonly remoteFns = new Map<
    string,
    WeakRef<(...args: unknown[]) => Promise<unknown>>
  >();
  private readonly fnIds = new WeakMap<object, string>();
  private readonly streams = new Map<string, StreamPort>();
  /** Recently closed remote stream ids, so late frames don't reopen them. */
  private readonly closedRemoteStreams = new Set<string>();
  private readonly released =
    typeof FinalizationRegistry === "function"
      ? new FinalizationRegistry<string>((f) => {
          if (this.remoteFns.get(f)?.deref() !== undefined) return;
          this.remoteFns.delete(f);
          this.post({ t: "rel", f });
        })
      : null;
  private closed = false;

  constructor(
    private readonly transport: Transport,
    private readonly options: EndpointOptions,
  ) {
    transport.onMessage((message) => this.onMessage(message));
  }

  handle(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  call<T = unknown>(method: string, args: unknown[] = []): Promise<T> {
    const token = this.options.outboundToken();
    return this.track(this.send<T>(method, args, token), token);
  }

  /** A call under a token the caller owns (a socket's), not a fresh one. */
  callWithToken<T = unknown>(
    token: string,
    method: string,
    args: unknown[] = [],
  ): Promise<T> {
    return this.send<T>(method, args, token);
  }

  private send<T>(
    method: string,
    args: unknown[],
    token: string | undefined,
  ): Promise<T> {
    const id = this.nextId++;
    let marshalled: unknown[];
    try {
      marshalled = this.marshal(args) as unknown[];
    } catch (error) {
      return Promise.reject(error);
    }
    return new Promise<T>((resolve, reject) => {
      if (this.closed) {
        reject(new Error("The plugin process is not running"));
        return;
      }
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      this.post({
        t: "call",
        id,
        m: method,
        a: marshalled,
        k: token,
        u: this.options.outboundActor?.(),
      });
    });
  }

  private track<T>(promise: Promise<T>, token: string | undefined): Promise<T> {
    const done = () => this.options.settled?.(token);
    promise.then(done, done);
    return promise;
  }

  /** Fire and forget: no reply is waited for. */
  notify(method: string, args: unknown[] = []): void {
    void this.call(method, args).catch(() => {});
  }

  openStream(): StreamPort {
    const sid = `${this.options.side}${this.nextId++}`;
    return this.port(sid);
  }

  /** Rejects everything still waiting, for when the child goes away. */
  close(reason: string): void {
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error(reason));
    this.pending.clear();
    for (const port of this.streams.values()) {
      port.destroy(new Error(reason));
    }
    this.streams.clear();
    this.closedRemoteStreams.clear();
    this.localFns.clear();
    this.remoteFns.clear();
    this.handlers.clear();
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  get functionCount(): number {
    return this.localFns.size;
  }

  get streamCount(): number {
    return this.streams.size;
  }

  private rememberClosedRemote(sid: string): void {
    if (sid.startsWith(this.options.side)) return;
    this.closedRemoteStreams.add(sid);
    if (this.closedRemoteStreams.size > 4096) {
      const oldest = this.closedRemoteStreams.values().next().value;
      if (oldest !== undefined) this.closedRemoteStreams.delete(oldest);
    }
  }

  private port(sid: string): StreamPort {
    let port = this.streams.get(sid);
    if (!port) {
      port = new StreamPort(sid, (frame) => this.post(frame));
      // A stream the other side fails must never take this process down.
      port.on("error", () => {});
      this.streams.set(sid, port);
      const drop = () => {
        if (this.streams.get(sid) === port) {
          this.streams.delete(sid);
          this.rememberClosedRemote(sid);
        }
      };
      port.on("close", drop);
    }
    return port;
  }

  private post(message: Wire): void {
    if (this.closed) return;
    this.transport.send(message);
  }

  /**
   * The child adds an error's causes, so core's log shows why a wrapped error
   * (a Drizzle "Failed query", say) happened. Core never sends its causes.
   */
  private wireError(error: unknown): WireError {
    return toWireError(error, this.options.side === "c");
  }

  marshal(value: unknown, depth = 0): unknown {
    if (depth > MAX_DEPTH) {
      throw new SandboxValueError("value nests too deep to cross");
    }
    if (value === null || value === undefined) return value;
    if (typeof value === "symbol") return undefined;
    if (typeof value === "function") {
      let id = this.fnIds.get(value);
      if (!id || !this.localFns.has(id)) {
        id = `${this.options.side}f${this.nextId++}`;
        this.fnIds.set(value, id);
        this.localFns.set(id, value as (...a: unknown[]) => unknown);
      }
      return { $f: id };
    }
    if (typeof value !== "object") return value;
    const hooked = this.options.marshalHook?.(value);
    if (hooked !== undefined) return hooked;
    if (value instanceof StreamPort) return { $s: value.sid };
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value instanceof Date) return value;
    if (value instanceof RegExp) return { $re: [value.source, value.flags] };
    if (value instanceof URL) return value.href;
    if (value instanceof Error) {
      return { $e: toWireError(value, this.options.side === "c") };
    }
    if (value instanceof AbortSignal) {
      return { $abort: this.marshalSignal(value, depth + 1) };
    }
    if (value instanceof Map) {
      return {
        $map: [...value.entries()].map(([k, v]) => [
          this.marshal(k, depth + 1),
          this.marshal(v, depth + 1),
        ]),
      };
    }
    if (value instanceof Set) {
      return { $set: [...value].map((v) => this.marshal(v, depth + 1)) };
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.marshal(item, depth + 1));
    }
    const proto = Object.getPrototypeOf(value);
    const plain = proto === Object.prototype || proto === null;
    if (!plain && this.options.strict && !isAllowedInstance(value)) {
      throw new SandboxValueError(
        `a ${proto?.constructor?.name ?? "class"} value can't be sent to a plugin process`,
      );
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item === undefined) continue;
      out[key] = this.marshal(item, depth + 1);
    }
    return out;
  }

  unmarshal(value: unknown, depth = 0): unknown {
    if (depth > MAX_DEPTH) throw new SandboxValueError("value nests too deep");
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Uint8Array) {
      return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
    if (value instanceof Date) return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.unmarshal(item, depth + 1));
    }
    const record = value as Record<string, unknown>;
    // Markers are objects with one key, so ordinary data with a "$" key
    // stays data.
    if (Object.keys(record).length === 1)
      return this.unmarshalMarker(record, depth);
    return this.unmarshalPlain(record, depth);
  }

  private unmarshalMarker(
    record: Record<string, unknown>,
    depth: number,
  ): unknown {
    if (typeof record.$f === "string") return this.remoteFn(record.$f);
    if (typeof record.$s === "string") return this.port(record.$s);
    if (record.$e && typeof record.$e === "object") {
      return fromWireError(record.$e as WireError);
    }
    if (record.$abort && typeof record.$abort === "object") {
      return this.remoteSignal(
        record.$abort as Record<string, unknown>,
        depth + 1,
      );
    }
    if (Array.isArray(record.$re)) {
      try {
        return new RegExp(String(record.$re[0]), String(record.$re[1]));
      } catch {
        return null;
      }
    }
    if (Array.isArray(record.$map)) {
      return new Map(
        (record.$map as unknown[]).map((pair) => {
          const [k, v] = Array.isArray(pair) ? pair : [];
          return [this.unmarshal(k, depth + 1), this.unmarshal(v, depth + 1)];
        }),
      );
    }
    if (Array.isArray(record.$set)) {
      return new Set(
        (record.$set as unknown[]).map((v) => this.unmarshal(v, depth + 1)),
      );
    }
    const hooked = this.options.unmarshalHook?.(record);
    if (hooked !== undefined) return hooked;
    return this.unmarshalPlain(record, depth);
  }

  private unmarshalPlain(
    record: Record<string, unknown>,
    depth: number,
  ): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record)) {
      // Never let a crossing value set a prototype.
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        continue;
      }
      out[key] = this.unmarshal(record[key], depth + 1);
    }
    return out;
  }

  /** A signal as data; a reason that can't cross becomes an AbortError. */
  private marshalSignal(signal: AbortSignal, depth: number): unknown {
    if (!signal.aborted) {
      return this.marshal(
        { aborted: false, watch: watchSignal(signal) },
        depth,
      );
    }
    try {
      return this.marshal({ aborted: true, reason: signal.reason }, depth);
    } catch {
      return this.marshal({ aborted: true, reason: abortError() }, depth);
    }
  }

  /** A signal from the other side, aborted here when it aborts there. */
  private remoteSignal(
    state: Record<string, unknown>,
    depth: number,
  ): AbortSignal {
    const controller = new AbortController();
    const watch = this.unmarshal(state.watch, depth + 1);
    if (state.aborted === true) {
      controller.abort(this.unmarshal(state.reason, depth + 1));
    } else if (typeof watch === "function") {
      void watch((reason: unknown) => controller.abort(reason)).catch(() => {});
    }
    return controller.signal;
  }

  private remoteFn(f: string): (...args: unknown[]) => Promise<unknown> {
    const cached = this.remoteFns.get(f)?.deref();
    if (cached) return cached;
    const fn = (...args: unknown[]) => {
      const id = this.nextId++;
      const token = this.options.outboundToken();
      let marshalled: unknown[];
      try {
        marshalled = this.marshal(args) as unknown[];
      } catch (error) {
        return Promise.reject(error);
      }
      return this.track(
        new Promise((resolve, reject) => {
          if (this.closed) {
            reject(new Error("The plugin process is not running"));
            return;
          }
          this.pending.set(id, { resolve, reject });
          this.post({
            t: "fn",
            id,
            f,
            a: marshalled,
            k: token,
            u: this.options.outboundActor?.(),
          });
        }),
        token,
      );
    };
    this.released?.register(fn, f);
    this.remoteFns.set(f, new WeakRef(fn));
    return fn;
  }

  private onMessage(message: Wire): void {
    try {
      this.dispatch(message);
    } catch (error) {
      this.options.onBadMessage?.((error as Error).message);
    }
  }

  private dispatch(message: Wire): void {
    if (!message || typeof message !== "object") {
      throw new Error("not an object");
    }
    switch (message.t) {
      case "ok":
      case "err": {
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.t === "err") {
          waiter.reject(fromWireError(message.e ?? { message: "failed" }));
          return;
        }
        try {
          waiter.resolve(this.unmarshal(message.v));
        } catch (error) {
          waiter.reject(error);
        }
        return;
      }
      case "rel":
        if (typeof message.f === "string") this.localFns.delete(message.f);
        return;
      case "s":
        if (typeof message.s !== "string") throw new Error("bad stream id");
        if (!["d", "e", "x", "a", "c"].includes(message.op)) {
          throw new Error("bad stream op");
        }
        // Late frames for a stream that already closed (ours or theirs) are
        // dropped instead of reopening a zombie port nobody will ever close.
        if (!this.streams.has(message.s)) {
          if (
            message.op === "e" ||
            message.op === "a" ||
            message.op === "c" ||
            message.s.startsWith(this.options.side) ||
            this.closedRemoteStreams.has(message.s)
          ) {
            return;
          }
        }
        this.port(message.s).receive(message.op, message.d);
        return;
      case "call":
      case "fn": {
        if (typeof message.id !== "number" || !Array.isArray(message.a)) {
          throw new Error("bad call");
        }
        if (message.k !== undefined && typeof message.k !== "string") {
          throw new Error("bad token");
        }
        const target =
          message.t === "call"
            ? this.handlers.get(message.m)
            : (this.localFns.get(message.f) as Handler | undefined);
        if (!target) {
          this.post({
            t: "err",
            id: message.id,
            e: {
              message:
                message.t === "call"
                  ? `Unknown method ${message.m}`
                  : "That function is gone",
              code: "SANDBOX_UNKNOWN",
            },
          });
          return;
        }
        let result: unknown;
        try {
          const args = this.unmarshal(message.a) as unknown[];
          result = this.options.inbound(
            message.k,
            () =>
              message.t === "call"
                ? (target as Handler)(args, message.k)
                : (target as (...a: unknown[]) => unknown)(...args),
            message.u,
          );
        } catch (error) {
          this.post({ t: "err", id: message.id, e: this.wireError(error) });
          return;
        }
        Promise.resolve(result).then(
          (v) => {
            let out: unknown;
            try {
              out = this.marshal(v);
            } catch (error) {
              this.post({ t: "err", id: message.id, e: this.wireError(error) });
              return;
            }
            this.post({ t: "ok", id: message.id, v: out });
          },
          (e) => this.post({ t: "err", id: message.id, e: this.wireError(e) }),
        );
        return;
      }
      default:
        throw new Error("unknown message");
    }
  }
}

function causeText(error: Error): string {
  let text = "";
  let cause: unknown = error.cause;
  for (let i = 0; i < 3 && cause instanceof Error; i++) {
    if (!error.message.includes(cause.message)) {
      text += `\nCause: ${cause.message}`;
    }
    cause = cause.cause;
  }
  return text;
}

export function toWireError(error: unknown, withCause = false): WireError {
  if (error instanceof Error) {
    const extra = error as Error & {
      code?: unknown;
      status?: unknown;
      statusCode?: unknown;
      resource?: unknown;
      requestTab?: unknown;
      requestKind?: unknown;
    };
    const status = extra.status ?? extra.statusCode;
    // A permission denial names what it refused, which is what a plugin
    // author needs to see.
    const resource =
      extra.code === "ERR_ACCESS_DENIED" && typeof extra.resource === "string"
        ? ` (${extra.resource})`
        : "";
    return {
      message: error.message + resource + (withCause ? causeText(error) : ""),
      name: error.name,
      code:
        typeof extra.code === "string" || typeof extra.code === "number"
          ? extra.code
          : undefined,
      status: typeof status === "number" ? status : undefined,
      ...(typeof extra.requestTab === "string"
        ? { requestTab: extra.requestTab }
        : {}),
      ...(typeof extra.requestKind === "string"
        ? { requestKind: extra.requestKind }
        : {}),
    };
  }
  return { message: String(error) };
}

export function fromWireError(wire: WireError): Error {
  const error = new Error(wire.message) as Error & {
    code?: string | number;
    status?: number;
    requestTab?: string;
    requestKind?: string;
  };
  if (wire.name) error.name = wire.name;
  if (wire.code !== undefined) error.code = wire.code;
  if (wire.status) error.status = wire.status;
  if (typeof wire.requestTab === "string") error.requestTab = wire.requestTab;
  if (typeof wire.requestKind === "string") {
    error.requestKind = wire.requestKind;
  }
  return error;
}

/** A Transport over a forked child's (or the child's own) IPC channel. */
export function processTransport(proc: {
  send?: (
    message: unknown,
    callback?: (error: Error | null) => void,
  ) => boolean;
  connected?: boolean;
  on: (event: "message", listener: (message: unknown) => void) => unknown;
}): Transport {
  return {
    // A process that just exited (a crash, a reload) can't take more; the
    // supervisor handles its exit, so a late message is dropped instead of
    // surfacing as an EPIPE that would take the server down.
    send: (message) => {
      if (proc.connected === false) return;
      try {
        proc.send?.(message, () => {});
      } catch {
        // the channel is already closed
      }
    },
    onMessage: (handler) => {
      proc.on("message", (message) => handler(message as Wire));
    },
  };
}

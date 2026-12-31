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

type Handler = (args: unknown[], token: string | undefined) => unknown;

interface EndpointOptions {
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
  /**
   * Core only: the other side sent something no honest runtime sends. The
   * line is dead from here on.
   */
  onAbuse?: (reason: string) => void;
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

class SandboxValueError extends Error {
  code = "SANDBOX_VALUE";
}

/** Only a runtime somebody changed sends this. */
class AbuseError extends Error {}

const MAX_DEPTH = 32;

/**
 * How many values one message to core may unfold to. A message can name the
 * same object in many places, so a small one can unfold without end.
 */
const MAX_VALUES = 5_000_000;

/** Streams a plugin may have opened towards core at once. */
const MAX_REMOTE_STREAMS = 5000;

/** A frame chunk: bytes, or a small object (stream heads, ws message flags). */
type StreamChunk = Uint8Array | { [key: string]: unknown };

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
  /** Bytes that came in and were not granted again yet. */
  private unread = 0;
  endMeta: unknown = undefined;
  private waiting: (() => void) | null = null;
  private remoteEnded = false;
  private remoteAborted = false;

  constructor(
    readonly sid: string,
    private readonly sendFrame: (frame: Wire) => void,
    /** Core's side: a listener that chokes on a chunk only ends this stream. */
    private readonly guarded = false,
  ) {
    super({ objectMode: true, highWaterMark: 16 });
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (!this.guarded || (event !== "data" && event !== "remote-end")) {
      return super.emit(event, ...args);
    }
    try {
      return super.emit(event, ...args);
    } catch (error) {
      this.destroy(error instanceof Error ? error : new Error(String(error)));
      return true;
    }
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

  override _write(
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

  override _final(callback: (error?: Error | null) => void): void {
    this.sendFrame({ t: "s", s: this.sid, op: "x", d: this.endMeta });
    callback();
    this.maybeClose();
  }

  override _read(): void {
    if (this.owed > 0) {
      const amount = this.owed;
      this.owed = 0;
      this.grant(amount);
    }
  }

  private grant(amount: number): void {
    this.unread -= amount;
    this.sendFrame({ t: "s", s: this.sid, op: "c", d: amount });
  }

  override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void,
  ) {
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
      // Never more than one window, whatever the other side says.
      if (typeof data !== "number" || !(data > 0)) return;
      this.credit = Math.min(this.credit + data, STREAM_WINDOW);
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
      // A sender that waits for credit never gets here with a full window.
      if (size > 0 && this.unread >= STREAM_WINDOW) {
        throw new AbuseError("more data than a stream may hold");
      }
      this.unread += size;
      if (this.push(chunk)) {
        if (size) this.grant(size);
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
  private remoteStreams = 0;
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
  /** Values read from the message being handled. */
  private valuesRead = 0;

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
    return this.request<T>({ t: "call", m: method }, args, token);
  }

  /** Sends a call or a function call and waits for its answer. */
  private request<T>(
    target: { t: "call"; m: string } | { t: "fn"; f: string },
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
        ...target,
        id,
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
      const remote = !sid.startsWith(this.options.side);
      if (remote && this.options.strict) {
        if (this.remoteStreams >= MAX_REMOTE_STREAMS) {
          throw new AbuseError("more streams than a plugin may open");
        }
        this.remoteStreams++;
      }
      port = new StreamPort(
        sid,
        (frame) => this.post(frame),
        this.options.strict,
      );
      // A stream the other side fails must never take this process down.
      port.on("error", () => {});
      this.streams.set(sid, port);
      const drop = () => {
        if (this.streams.get(sid) === port) {
          this.streams.delete(sid);
          if (remote && this.options.strict) this.remoteStreams--;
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
      return { $f: this.localFnId(value as (...a: unknown[]) => unknown) };
    }
    if (typeof value !== "object") return value;
    const hooked = this.options.marshalHook?.(value);
    if (hooked !== undefined) return hooked;
    if (value instanceof StreamPort) return { $s: value.sid };
    if (value instanceof Uint8Array || value instanceof Date) return value;
    if (Array.isArray(value)) {
      return value.map((item) => this.marshal(item, depth + 1));
    }
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) {
      return this.marshalFields(value, depth);
    }
    return this.marshalInstance(value, depth);
  }

  /** The id the other side calls a function by, the same one every time. */
  private localFnId(fn: (...a: unknown[]) => unknown): string {
    const known = this.fnIds.get(fn);
    if (known && this.localFns.has(known)) return known;
    const id = `${this.options.side}f${this.nextId++}`;
    this.fnIds.set(fn, id);
    this.localFns.set(id, fn);
    return id;
  }

  private marshalInstance(value: object, depth: number): unknown {
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    if (value instanceof RegExp) return { $re: [value.source, value.flags] };
    if (value instanceof URL) return value.href;
    if (value instanceof Error) return { $e: this.wireError(value) };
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
    if (this.options.strict) {
      const name = Object.getPrototypeOf(value)?.constructor?.name ?? "class";
      throw new SandboxValueError(
        `a ${name} value can't be sent to a plugin process`,
      );
    }
    return this.marshalFields(value, depth);
  }

  private marshalFields(value: object, depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) out[key] = this.marshal(item, depth + 1);
    }
    return out;
  }

  unmarshal(value: unknown, depth = 0): unknown {
    if (depth > MAX_DEPTH) throw new SandboxValueError("value nests too deep");
    if (this.options.strict && ++this.valuesRead > MAX_VALUES) {
      throw new AbuseError("a message with too many values");
    }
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
      const token = this.options.outboundToken();
      return this.track(this.request({ t: "fn", f }, args, token), token);
    };
    this.released?.register(fn, f);
    this.remoteFns.set(f, new WeakRef(fn));
    return fn;
  }

  private onMessage(message: Wire): void {
    if (this.closed) return;
    this.valuesRead = 0;
    try {
      this.dispatch(message);
    } catch (error) {
      const reason = (error as Error).message;
      if (error instanceof AbuseError && this.options.onAbuse) {
        this.close(`The plugin process was ended: ${reason}`);
        this.options.onAbuse(reason);
        return;
      }
      this.options.onBadMessage?.(reason);
    }
  }

  private dispatch(message: Wire): void {
    if (!message || typeof message !== "object") {
      throw new Error("not an object");
    }
    switch (message.t) {
      case "ok":
      case "err":
        this.settle(message);
        return;
      case "rel":
        if (typeof message.f === "string") this.localFns.delete(message.f);
        return;
      case "s":
        this.streamFrame(message);
        return;
      case "call":
      case "fn":
        this.answer(message);
        return;
      default:
        throw new Error("unknown message");
    }
  }

  /** An answer to a call of ours. */
  private settle(message: Extract<Wire, { t: "ok" | "err" }>): void {
    const waiter = this.pending.get(message.id);
    if (!waiter) return;
    this.pending.delete(message.id);
    try {
      if (message.t === "ok") waiter.resolve(this.unmarshal(message.v));
      else waiter.reject(fromWireError(message.e ?? { message: "failed" }));
    } catch (error) {
      waiter.reject(error);
      if (error instanceof AbuseError) throw error;
    }
  }

  private streamFrame(message: Extract<Wire, { t: "s" }>): void {
    const { s: sid, op, d } = message;
    if (typeof sid !== "string") throw new Error("bad stream id");
    if (!["d", "e", "x", "a", "c"].includes(op)) {
      throw new Error("bad stream op");
    }
    // Late frames for a stream that already closed (ours or theirs) are
    // dropped instead of reopening a zombie port nobody will ever close.
    const late =
      ["e", "a", "c"].includes(op) ||
      sid.startsWith(this.options.side) ||
      this.closedRemoteStreams.has(sid);
    if (late && !this.streams.has(sid)) return;
    this.port(sid).receive(op, d);
  }

  /** Runs what the other side asked for and sends back what came of it. */
  private answer(message: Extract<Wire, { t: "call" | "fn" }>): void {
    const { id } = message;
    if (typeof id !== "number" || !Array.isArray(message.a)) {
      throw new Error("bad call");
    }
    if (message.k !== undefined && typeof message.k !== "string") {
      throw new Error("bad token");
    }
    const fail = (error: unknown) =>
      this.post({ t: "err", id, e: this.wireError(error) });
    const run = this.target(message);
    if (!run) {
      const text =
        message.t === "call"
          ? `Unknown method ${message.m}`
          : "That function is gone";
      this.post({
        t: "err",
        id,
        e: { message: text, code: "SANDBOX_UNKNOWN" },
      });
      return;
    }
    let result: unknown;
    try {
      const args = this.unmarshal(message.a) as unknown[];
      result = this.options.inbound(message.k, () => run(args), message.u);
    } catch (error) {
      if (error instanceof AbuseError) throw error;
      fail(error);
      return;
    }
    Promise.resolve(result)
      .then((v) => this.post({ t: "ok", id, v: this.marshal(v) }))
      .catch(fail);
  }

  private target(
    message: Extract<Wire, { t: "call" | "fn" }>,
  ): ((args: unknown[]) => unknown) | null {
    if (message.t === "call") {
      const handler = this.handlers.get(message.m);
      return handler ? (args) => handler(args, message.k) : null;
    }
    const fn = this.localFns.get(message.f);
    return fn ? (args) => fn(...args) : null;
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
  send?: (message: Wire, callback: (error: Error | null) => void) => boolean;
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

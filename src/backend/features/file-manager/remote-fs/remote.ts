import type { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import type { Worker } from "node:worker_threads";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import {
  WINDOW_BYTES,
  type Call,
  type FromWorker,
  type ToWorker,
} from "./messages.js";
import { startRemoteWorker } from "./start-worker.js";
import type { RemoteFs, RemoteItem, RemoteLogin } from "./types.js";

const MINUTE = 60_000;

/**
 * How long a server may take, whatever it sends in the meantime. Transfers
 * have no end time, only a limit on standing still.
 */
export const DEADLINES = {
  open: MINUTE,
  home: MINUTE,
  size: MINUTE,
  readRange: 2 * MINUTE,
  ping: MINUTE,
  mkdir: MINUTE,
  rename: MINUTE,
  list: 2 * MINUTE,
  remove: 30 * MINUTE,
  stall: MINUTE,
  /** Before an upload starts, a server may first copy the old file. */
  begin: 10 * MINUTE,
};

/** Uploads are sent on in pieces this big. */
const PIECE_BYTES = 256 * 1024;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  onData?: (data: Uint8Array) => void;
  onUsed?: (bytes: number) => void;
}

/** The other end of worker.ts: a file system that lives in a worker. */
class WorkerFs implements RemoteFs {
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private failure: Error | null = null;

  constructor(private readonly worker: Worker) {
    worker.on("message", (message: FromWorker) => this.receive(message));
    worker.on("error", (error: NodeJS.ErrnoException) =>
      this.end(
        new RemoteStopError(
          error.code === "ERR_WORKER_OUT_OF_MEMORY" ||
            error.message === "Too much memory in use"
            ? "The file server sent more than Termix can hold, so the connection was closed"
            : "The file connection stopped because of an error",
        ),
      ),
    );
    worker.on("exit", () =>
      this.end(new RemoteStopError("The file connection ended")),
    );
  }

  open(
    protocol: string,
    login: RemoteLogin,
    settings: unknown,
  ): Promise<unknown> {
    return this.ask(
      0,
      { t: "open", protocol, login, settings },
      DEADLINES.open,
    );
  }

  get closed(): boolean {
    return this.failure !== null;
  }

  close(): void {
    if (this.failure) return;
    this.post({ t: "close" });
    this.failWith(new RemoteStopError("The file connection was closed"));
    // It leaves by itself unless it is stuck.
    setTimeout(() => void this.worker.terminate(), 1000).unref();
  }

  /** Ends the worker at once, even one that no longer listens. */
  private end(error: Error): void {
    if (this.failure) return;
    this.failWith(error);
    void this.worker.terminate();
  }

  private failWith(error: Error): void {
    this.failure = error;
    for (const entry of [...this.pending.values()]) entry.reject(error);
    this.pending.clear();
  }

  private post(message: ToWorker, transfer: ArrayBuffer[] = []): void {
    this.worker.postMessage(message, transfer);
  }

  private receive(message: FromWorker): void {
    if (message.t === "closed") {
      this.end(new RemoteStopError("The file server closed the connection"));
      return;
    }
    const id = message.t === "opened" ? 0 : message.id;
    const entry = this.pending.get(id);
    if (!entry) return;
    if (message.t === "data") entry.onData?.(message.data);
    else if (message.t === "used") entry.onUsed?.(message.bytes);
    else {
      this.pending.delete(id);
      if (message.t === "failed") {
        entry.reject(
          message.taken
            ? new RemoteTakenError()
            : message.stop
              ? new RemoteStopError(message.message)
              : new Error(message.message),
        );
      } else entry.resolve(message.t === "done" ? message.value : undefined);
    }
  }

  /**
   * Whether something asked for earlier still runs. A server may do one thing
   * at a time, so waiting for that does not count as being slow.
   */
  private waitsInLine(id: number): boolean {
    for (const other of this.pending.keys()) if (other < id) return true;
    return false;
  }

  private expire(): void {
    this.end(
      new RemoteStopError(
        "The file server took too long, so the connection was closed",
      ),
    );
  }

  private async ask(
    id: number,
    message: ToWorker,
    deadline: number,
  ): Promise<unknown> {
    if (this.failure) throw this.failure;
    const late = () => {
      if (this.waitsInLine(id)) timer = setTimeout(late, deadline);
      else this.expire();
    };
    let timer = setTimeout(late, deadline);
    try {
      return await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.post(message);
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private call<T>(call: Call, ...args: unknown[]): Promise<T> {
    const id = this.nextId++;
    return this.ask(
      id,
      { t: "call", id, call, args },
      DEADLINES[call],
    ) as Promise<T>;
  }

  home = () => this.call<string>("home");
  list = (dir: string) => this.call<RemoteItem[]>("list", dir);
  size = (path: string) => this.call<number>("size", path);
  readRange = (path: string, start: number, length: number) =>
    this.call<Uint8Array>("readRange", path, start, length);
  mkdir = (path: string) => this.call<void>("mkdir", path);
  remove = (path: string, isDirectory: boolean) =>
    this.call<void>("remove", path, isDirectory);
  rename = (from: string, to: string) => this.call<void>("rename", from, to);
  ping = () => this.call<void>("ping");

  /** Ends a transfer when the server side stands still. */
  private stallTimer(
    id: number,
    waitsForServer: () => boolean,
    limit = () => DEADLINES.stall,
  ) {
    let quiet = 0;
    const step = DEADLINES.stall / 10;
    const timer = setInterval(() => {
      quiet = waitsForServer() && !this.waitsInLine(id) ? quiet + step : 0;
      if (quiet >= limit()) this.expire();
    }, step);
    return {
      moved: () => {
        quiet = 0;
      },
      stop: () => clearInterval(timer),
    };
  }

  async downloadTo(sink: Writable, path: string, start: number): Promise<void> {
    if (this.failure) throw this.failure;
    const id = this.nextId++;
    let unused = 0;
    let started = false;
    let stopped: Error | null = null;
    const stall = this.stallTimer(id, () => unused === 0 || stopped !== null);
    const sent = finished(sink, { readable: false });
    sent.catch(() => {});
    try {
      await new Promise((resolve, reject) => {
        this.pending.set(id, {
          resolve,
          reject,
          onData: (data) => {
            if (stopped) return;
            stall.moved();
            started = true;
            unused += data.length;
            sink.write(
              Buffer.from(data.buffer, data.byteOffset, data.byteLength),
              (error) => {
                if (error) return;
                unused -= data.length;
                if (!this.failure) {
                  this.post({ t: "used", id, bytes: data.length });
                }
              },
            );
          },
        });
        sent.catch((error) => {
          stopped = error;
          if (!this.failure) this.post({ t: "abort", id });
        });
        this.post({ t: "download", id, path, start });
      });
      stall.stop();
      sink.end();
      await sent;
    } catch (error) {
      if (started) sink.destroy(error as Error);
      throw stopped ?? error;
    } finally {
      stall.stop();
    }
  }

  async uploadFrom(
    source: Readable,
    path: string,
    overwrite = true,
  ): Promise<void> {
    if (this.failure) throw this.failure;
    const id = this.nextId++;
    let unused = 0;
    let complete = false;
    let wake: (() => void) | null = null;
    let taken = false;
    const stall = this.stallTimer(
      id,
      () => complete || unused > 0,
      () => (taken ? DEADLINES.stall : DEADLINES.begin),
    );
    const send = (pieces: Buffer[], bytes: number) => {
      const data = new Uint8Array(bytes);
      let at = 0;
      for (const piece of pieces) {
        data.set(piece, at);
        at += piece.length;
      }
      unused += bytes;
      stall.moved();
      this.post({ t: "data", id, data }, [data.buffer]);
    };
    const result = new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve,
        reject,
        onUsed: (bytes) => {
          stall.moved();
          taken = true;
          unused -= bytes;
          wake?.();
        },
      });
    });
    let over = false;
    const ended = () => {
      over = true;
      wake?.();
    };
    result.then(ended, ended);
    this.post({ t: "upload", id, path, overwrite });
    try {
      let pieces: Buffer[] = [];
      let bytes = 0;
      const pump = (async () => {
        for await (const chunk of source as AsyncIterable<Buffer>) {
          pieces.push(chunk);
          bytes += chunk.length;
          if (bytes < PIECE_BYTES) continue;
          while (!over && unused >= WINDOW_BYTES) {
            await new Promise<void>((resolve) => (wake = resolve));
          }
          if (over) return;
          send(pieces, bytes);
          pieces = [];
          bytes = 0;
        }
        if (over) return;
        if (bytes > 0) send(pieces, bytes);
        complete = true;
        this.post({ t: "data", id });
      })();
      pump.catch(() => {
        if (!this.failure) this.post({ t: "abort", id });
      });
      await result;
    } finally {
      stall.stop();
      if (!complete) source.destroy();
    }
  }
}

/** Opens a file session in a worker of its own. */
export async function openRemote(
  protocol: string,
  login: RemoteLogin,
  settings: unknown,
): Promise<RemoteFs> {
  const fs = new WorkerFs(startRemoteWorker());
  try {
    await fs.open(protocol, login, settings);
    return fs;
  } catch (error) {
    fs.close();
    throw error;
  }
}

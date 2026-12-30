import { Readable, Writable } from "node:stream";
import { finished } from "node:stream/promises";
import { parentPort, type MessagePort } from "node:worker_threads";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import { WINDOW_BYTES, type FromWorker, type ToWorker } from "./messages.js";
import type { RemoteFs, RemoteProtocol } from "./types.js";
import { getErrorMessage } from "../../../utils/error-message.js";

// Worker entry (remote-fs/worker.js once built): one FTP, WebDAV or SMB
// session per worker, so whatever its server sends stays in here.

const PROTOCOLS: Record<string, () => Promise<RemoteProtocol>> = {
  ftp: async () => (await import("./ftp.js")).ftpProtocol as RemoteProtocol,
  webdav: async () =>
    (await import("./webdav.js")).webdavProtocol as RemoteProtocol,
  smb: async () => (await import("./smb.js")).smbProtocol as RemoteProtocol,
};

/**
 * The heap limit does not count buffers, so those are checked by hand. Used
 * ones stay counted until they are cleaned up, so a fast copy may go over the
 * first number for a moment. Only staying there ends the worker.
 */
const MAX_BUFFER_BYTES = 128 * 1024 * 1024;
const PEAK_BUFFER_BYTES = 384 * 1024 * 1024;
const CHECK_MS = 100;
const MAX_CHECKS_OVER = 20;

interface Transfer {
  push?: (data: Uint8Array | null) => void;
  abort?: () => void;
  used?: (bytes: number) => void;
}

function serve(port: MessagePort): void {
  const transfers = new Map<number, Transfer>();
  let fs: RemoteFs | null = null;
  const post = (message: FromWorker, transfer: ArrayBuffer[] = []) =>
    port.postMessage(message, transfer);

  let checksOver = 0;
  setInterval(() => {
    const { arrayBuffers } = process.memoryUsage();
    checksOver = arrayBuffers > MAX_BUFFER_BYTES ? checksOver + 1 : 0;
    if (arrayBuffers > PEAK_BUFFER_BYTES || checksOver > MAX_CHECKS_OVER) {
      throw new RemoteStopError("Too much memory in use");
    }
    if (fs?.closed) {
      post({ t: "closed" });
      fs = null;
    }
  }, CHECK_MS);

  /** Sends what is written to the server side, a few MB ahead at most. */
  const downloadSink = (id: number) => {
    let unused = 0;
    let resume: (() => void) | null = null;
    const sink = new Writable({
      highWaterMark: 256 * 1024,
      write(chunk: Buffer, _encoding, done) {
        const data = new Uint8Array(chunk);
        unused += data.length;
        post({ t: "data", id, data }, [data.buffer]);
        if (unused < WINDOW_BYTES) done();
        else resume = done;
      },
    });
    transfers.set(id, {
      abort: () => sink.destroy(new Error("The download was stopped")),
      used: (bytes) => {
        unused -= bytes;
        if (unused >= WINDOW_BYTES) return;
        const go = resume;
        resume = null;
        go?.();
      },
    });
    return sink;
  };

  const uploadSource = (id: number) => {
    const queue: Array<Uint8Array | null> = [];
    let wanted = false;
    const give = () => {
      while (wanted && queue.length > 0) {
        const data = queue.shift()!;
        wanted = false;
        // Counted when it is taken, so the other side waits for us.
        if (data) post({ t: "used", id, bytes: data.length });
        source.push(
          data && Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        );
      }
    };
    const source = new Readable({
      highWaterMark: 1,
      read() {
        wanted = true;
        give();
      },
    });
    transfers.set(id, {
      push: (data) => {
        queue.push(data);
        give();
      },
      abort: () => source.destroy(new Error("The upload was stopped")),
    });
    return source;
  };

  const run = async (message: ToWorker): Promise<unknown> => {
    if (message.t === "open") {
      const protocol = await PROTOCOLS[message.protocol]();
      fs = await protocol.open(message.login, message.settings);
      return;
    }
    if (!fs || fs.closed) throw new RemoteStopError("The connection is closed");
    if (message.t === "call") {
      return (fs[message.call] as (...args: unknown[]) => Promise<unknown>)(
        ...message.args,
      );
    }
    if (message.t === "download") {
      const sink = downloadSink(message.id);
      const sent = finished(sink);
      sent.catch(() => {});
      await fs.downloadTo(sink, message.path, message.start);
      if (!sink.writableEnded) sink.end();
      await sent;
    } else if (message.t === "upload") {
      const source = uploadSource(message.id);
      source.on("error", () => {});
      await fs.uploadFrom(source, message.path, message.overwrite);
    }
  };

  port.on("message", (message: ToWorker) => {
    switch (message.t) {
      case "data":
        transfers.get(message.id)?.push?.(message.data ?? null);
        return;
      case "abort":
        transfers.get(message.id)?.abort?.();
        return;
      case "used":
        transfers.get(message.id)?.used?.(message.bytes);
        return;
      case "close":
        fs?.close();
        port.close();
        // Leaves time for a goodbye to the server.
        setTimeout(() => process.exit(0), 200);
        return;
    }
    const id = message.t === "open" ? 0 : message.id;
    run(message)
      .then(
        (value) =>
          post(
            message.t === "open" ? { t: "opened" } : { t: "done", id, value },
          ),
        (error) =>
          post({
            t: "failed",
            id,
            message: getErrorMessage(error),
            stop: error instanceof RemoteStopError,
            taken: error instanceof RemoteTakenError,
          }),
      )
      .finally(() => transfers.delete(id));
  });
}

if (parentPort) serve(parentPort);

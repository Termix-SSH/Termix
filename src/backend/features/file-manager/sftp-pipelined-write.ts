type SFTPWrapper = import("ssh2").SFTPWrapper;
type OpenMode = import("ssh2").OpenMode;

const WRITE_CHUNK = 64 * 1024;
const MAX_IN_FLIGHT = 64;
const STALL_MS = 60_000;
const CLOSE_ACK_MS = 10_000;
const ASK_MS = 5_000;

/**
 * SFTP only says "Failure" for a full disk, so the host is asked how much room
 * is left while the file still takes it up.
 */
function explain(sftp: SFTPWrapper, path: string, err: Error): Promise<Error> {
  if ((err as { code?: unknown }).code !== 4) return Promise.resolve(err);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(err), ASK_MS);
    const answer = (reason: Error) => {
      clearTimeout(timer);
      resolve(reason);
    };
    try {
      sftp.ext_openssh_statvfs(path, (failed, info) => {
        const free = Number(info?.f_bavail) * Number(info?.f_frsize);
        answer(
          !failed && free < WRITE_CHUNK
            ? Object.assign(new Error("No space left on the host"), {
                code: "ENOSPC",
              })
            : err,
        );
      });
    } catch {
      // The host does not know this question.
      answer(err);
    }
  });
}

/**
 * Streams `source` into a remote file with many WRITE requests in flight.
 * ssh2's createWriteStream waits for each ack before the next write, which
 * caps throughput at one chunk per round trip.
 *
 * Always settles. No answer from the host for stallMs fails the upload, and a
 * missing close ack after every byte was acked still counts as written.
 */
export function pipelineWriteToSftp(
  sftp: SFTPWrapper,
  path: string,
  source: NodeJS.ReadableStream,
  {
    stallMs = STALL_MS,
    closeAckMs = CLOSE_ACK_MS,
    flags = "w" as OpenMode,
    start = 0,
    /** Leaves the source unread when the file can't be opened. */
    keepSource = false,
  } = {},
): {
  done: Promise<number>;
  abort: () => void;
  hasOpened: () => boolean;
  /** Bytes from start the host has confirmed without a gap. */
  confirmed: () => number;
} {
  let abortHook: () => void = () => {};
  let openedSuccessfully = false;
  let confirmedTo = start;
  // Pieces the host confirmed before an earlier one, by where they begin.
  const early = new Map<number, number>();
  const confirm = (from: number, to: number) => {
    early.set(from, to);
    for (let next = early.get(confirmedTo); next !== undefined;) {
      early.delete(confirmedTo);
      confirmedTo = next;
      next = early.get(confirmedTo);
    }
  };

  const done = new Promise<number>((resolve, reject) => {
    let handle: Buffer | undefined;
    let inFlight = 0;
    let ended = false;
    let settled = false;
    let written = 0;
    let position = start;
    let opened = false;
    let lastAnswer = Date.now();
    const queue: Buffer[] = [];

    const watchdog = setInterval(
      () => {
        // A slow browser is fine; only time spent waiting on the host counts.
        const waitingOnHost = !opened || inFlight > 0;
        if (!settled && waitingOnHost && Date.now() - lastAnswer >= stallMs) {
          fail(new Error("Upload stalled, the host stopped answering"));
        }
      },
      Math.max(50, Math.min(5000, stallMs / 4)),
    );
    watchdog.unref?.();

    const closeHandle = (cb: (err?: Error) => void) => {
      if (!handle) return cb();
      const h = handle;
      handle = undefined;
      let answered = false;
      const answer = (err?: Error) => {
        if (answered) return;
        answered = true;
        clearTimeout(timer);
        cb(err);
      };
      const timer = setTimeout(() => answer(), closeAckMs);
      sftp.close(h, (err) => answer(err ?? undefined));
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      queue.length = 0;
      source.removeListener("data", onData);
      // Drain the rest of the body so the HTTP request can finish cleanly.
      if (!keepSource || openedSuccessfully) source.resume();
      void explain(sftp, path, err).then((reason) =>
        closeHandle(() => reject(reason)),
      );
    };
    const maybeFinish = () => {
      if (settled || !ended || inFlight > 0 || queue.length > 0) return;
      settled = true;
      clearInterval(watchdog);
      closeHandle((err) => (err ? reject(err) : resolve(written)));
    };
    // Dispatch queued bytes while fewer than MAX_IN_FLIGHT writes are pending.
    const pump = () => {
      while (
        !settled &&
        handle &&
        queue.length > 0 &&
        inFlight < MAX_IN_FLIGHT
      ) {
        const buf = queue[0];
        const len = Math.min(WRITE_CHUNK, buf.length);
        const piece = buf.subarray(0, len);
        if (len === buf.length) queue.shift();
        else queue[0] = buf.subarray(len);
        if (inFlight === 0) lastAnswer = Date.now();
        inFlight++;
        const from = position;
        sftp.write(handle, piece, 0, len, position, (err) => {
          inFlight--;
          lastAnswer = Date.now();
          if (err) return fail(err);
          written += len;
          confirm(from, from + len);
          pump();
          maybeFinish();
        });
        position += len;
      }
      if (!settled && !ended && queue.length === 0) source.resume();
    };
    function onData(chunk: Buffer) {
      source.pause();
      queue.push(chunk);
      pump();
    }

    abortHook = () => fail(new Error("Upload aborted"));
    // Attached before open() so an early source error rejects instead of throwing.
    source.on("error", fail);
    source.once("end", () => {
      ended = true;
      maybeFinish();
    });

    sftp.open(path, flags as OpenMode, (err, h) => {
      opened = true;
      lastAnswer = Date.now();
      if (err) return fail(err);
      openedSuccessfully = true;
      if (settled) {
        sftp.close(h, () => {});
        return;
      }
      handle = h;
      source.on("data", onData);
    });
  });

  return {
    done,
    abort: () => abortHook(),
    hasOpened: () => openedSuccessfully,
    confirmed: () => confirmedTo - start,
  };
}

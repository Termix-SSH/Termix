import {
  getFileManagerApiForSession,
  handleApiError,
  isFtpSession,
} from "./client";
import type { TransferSpeed } from "../lib/transfer-speed";

/** Smaller files are sent again faster than they are continued. */
export const RESUMABLE_MIN_BYTES = 16 * 1024 * 1024;
const EDGE_BYTES = 1024 * 1024;
const FULL_CHUNK_BYTES = 8 * 1024 * 1024;
const MIN_CHUNK_BYTES = 512 * 1024;
/** The host takes chunks up to 128 MB ahead of what it has without a gap. */
const AHEAD_BYTES = 96 * 1024 * 1024;
const STALLED_MS = 3 * 60_000;
const GIVE_UP_MS = 10 * 60_000;
const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 30_000;

/**
 * Upload requests this window has open at once, over all its uploads. The
 * browser allows 6 per server and two live streams are always open, so this
 * leaves two for everything else, also on a slow line.
 */
const MAX_REQUESTS = 2;
let open = 0;
const line: (() => void)[] = [];

export async function withUploadSlot<T>(work: () => Promise<T>): Promise<T> {
  if (open >= MAX_REQUESTS)
    await new Promise<void>((resolve) => line.push(resolve));
  else open += 1;
  try {
    return await work();
  } finally {
    const next = line.shift();
    if (next) next();
    else open -= 1;
  }
}

/** 106 bits, enough to tell two versions of one file apart. Not for security. */
function hash(parts: Uint8Array[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  let c = 0x9e3779b9;
  let d = 0x5f356495;
  for (const bytes of parts) {
    for (const byte of bytes) {
      a = Math.imul(a ^ byte, 2654435761);
      b = Math.imul(b ^ byte, 1597334677);
      c = Math.imul(c ^ byte ^ (a >>> 13), 2246822507);
      d = Math.imul(d ^ byte ^ (b >>> 16), 3266489909);
    }
  }
  return [a, b, c, d]
    .map((n) => (n >>> 0).toString(16).padStart(8, "0"))
    .join("");
}

/** Tells the same file from another one of the same name, size and time. */
export async function fingerprintOf(file: Blob): Promise<string> {
  const edges = [file.slice(0, EDGE_BYTES)];
  if (file.size > EDGE_BYTES)
    edges.push(file.slice(Math.max(EDGE_BYTES, file.size - EDGE_BYTES)));
  return hash(
    await Promise.all(
      edges.map(async (edge) => new Uint8Array(await edge.arrayBuffer())),
    ),
  );
}

/** What is still to send, in pieces of at most `size` bytes. */
export function missingChunks(
  total: number,
  received: [number, number][],
  size: number,
): { from: number; to: number }[] {
  const chunks: { from: number; to: number }[] = [];
  const fill = (from: number, to: number) => {
    for (let at = from; at < to; at += size)
      chunks.push({ from: at, to: Math.min(at + size, to) });
  };
  let at = 0;
  for (const [from, to] of received) {
    fill(at, from);
    at = Math.max(at, to);
  }
  fill(at, total);
  return chunks;
}

type StartAnswer =
  | { resumable: false }
  | {
      resumable: true;
      id: string;
      lease: string;
      chunkBytes: number;
      offset: number;
      received: [number, number][];
    };

interface UploadError {
  status?: number;
  code?: string;
  dropped: boolean;
}

function describe(error: unknown): UploadError {
  const response = (
    error as {
      response?: {
        status?: number;
        data?: { code?: string; disconnected?: boolean };
      };
    }
  )?.response;
  const status = response?.status;
  const code = response?.data?.code;
  return {
    status,
    code,
    // No answer, a proxy or server that is down, or a lost SSH session.
    dropped:
      status === undefined ||
      status >= 500 ||
      status === 408 ||
      status === 429 ||
      response?.data?.disconnected === true,
  };
}

const ASK_AGAIN = new Set(["resume", "offset", "unknown"]);

/** Waits, but goes on as soon as the browser is back online. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
    signal?.addEventListener("abort", done);
  });
}

export interface ResumableUploadOptions {
  sessionId: string;
  directory: string;
  name: string;
  file: File;
  overwrite: boolean;
  uploadRoot?: string;
  speed?: TransferSpeed;
  signal?: AbortSignal;
  onProgress?: (sent: number) => void;
  /** Brings a lost SSH session back. */
  reconnect?: () => Promise<unknown>;
}

/** Whether an upload of this size to this session is worth continuing. */
export function wantsResume(sessionId: string, size: number): boolean {
  return size >= RESUMABLE_MIN_BYTES && !isFtpSession(sessionId);
}

/**
 * Sends a file in chunks and goes on after a drop, a restart of Termix or a
 * reload. Resolves false when the host can't do that and nothing was sent.
 * Stopping deletes what the host has so far.
 */
export async function uploadResumable(
  options: ResumableUploadOptions,
): Promise<boolean> {
  const { sessionId, file, signal } = options;
  const api = getFileManagerApiForSession(sessionId);
  const fingerprint = await fingerprintOf(file);
  const place = {
    sessionId,
    overwrite: options.overwrite,
    ...(options.uploadRoot ? { uploadRoot: options.uploadRoot } : {}),
  };
  let id: string | null = null;
  let chunkBytes = Infinity;
  let most = 0;
  let movedAt = Date.now();
  let delay = FIRST_WAIT_MS;
  let fruitless = 0;
  /** Set while the last step may have worked without us hearing of it. */
  let finishing: string | null = null;

  const moved = (bytes: number) => {
    if (bytes <= most) return;
    most = bytes;
    movedAt = Date.now();
    delay = FIRST_WAIT_MS;
    fruitless = 0;
  };
  const finish = async (upload: string, lease: string) => {
    finishing = lease;
    await api.post(
      `/uploads/${encodeURIComponent(upload)}/finish`,
      { ...place, lease },
      { timeout: 0 },
    );
    options.onProgress?.(file.size);
    return true;
  };

  const discard = async (upload: string) => {
    await api
      .delete(`/uploads/${encodeURIComponent(upload)}`, {
        params: { sessionId },
      })
      .catch(() => {});
  };
  /** Waits longer each time, and gets the session back after a lost line. */
  const pause = async (dropped: boolean) => {
    await wait(delay, signal);
    delay = Math.min(delay * 2, LONGEST_WAIT_MS);
    if (dropped && !signal?.aborted) {
      await options.reconnect?.().catch(() => {});
      await options.speed?.tellAgain().catch(() => {});
    }
  };
  /** Gives up when trying again is no use, otherwise gets ready for it. */
  const recover = async (error: unknown) => {
    // A file that changed or went away can't be read any more.
    await file.slice(0, 1).arrayBuffer();
    const { status, code, dropped } = describe(error);
    if (!dropped) finishing = null;
    fruitless += 1;
    // A proxy with a small body limit, or a line too bad for big pieces.
    const tooBig = status === 413 && chunkBytes > MIN_CHUNK_BYTES;
    if (id && !finishing && (tooBig || (dropped && fruitless > 2)))
      chunkBytes = Math.max(
        MIN_CHUNK_BYTES,
        Math.min(chunkBytes, FULL_CHUNK_BYTES) / 2,
      );
    if (tooBig && id) return;
    const again = dropped || (code !== undefined && ASK_AGAIN.has(code));
    if (!again || Date.now() - movedAt > GIVE_UP_MS)
      handleApiError(error, "upload SSH file");
    await pause(dropped);
  };

  /** Sends everything the host does not have, several chunks at once. */
  async function send(start: Extract<StartAnswer, { resumable: true }>) {
    const round = new AbortController();
    const stop = () => round.abort();
    signal?.addEventListener("abort", stop);
    const chunks = missingChunks(
      file.size,
      start.received,
      Math.min(chunkBytes, start.chunkBytes),
    );
    let confirmed = start.offset;
    let sent = start.received.reduce((sum, [from, to]) => sum + to - from, 0);
    const underWay = new Map<number, number>();
    const show = () => {
      let bytes = sent;
      for (const part of underWay.values()) bytes += part;
      options.onProgress?.(Math.min(bytes, file.size));
    };
    moved(sent);
    show();

    const one = async (chunk: { from: number; to: number }) => {
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const mine = new AbortController();
      const giveUp = () => mine.abort();
      round.signal.addEventListener("abort", giveUp);
      const alive = () => {
        clearTimeout(watchdog);
        watchdog = setTimeout(giveUp, STALLED_MS);
      };
      const size = chunk.to - chunk.from;
      try {
        await withUploadSlot(async () => {
          round.signal.throwIfAborted();
          alive();
          const { data } = await api.put<{ offset: number }>(
            `/uploads/${encodeURIComponent(start.id)}/chunk`,
            file.slice(chunk.from, chunk.to),
            {
              params: {
                sessionId,
                lease: start.lease,
                offset: chunk.from,
                ...(options.speed ? { transfer: options.speed.id } : {}),
              },
              headers: { "Content-Type": "application/octet-stream" },
              timeout: 0,
              signal: mine.signal,
              onUploadProgress: (event: { loaded: number }) => {
                alive();
                underWay.set(chunk.from, Math.min(event.loaded, size));
                show();
              },
            },
          );
          confirmed = Math.max(confirmed, data.offset);
          sent += size;
          moved(sent);
        });
      } finally {
        clearTimeout(watchdog);
        round.signal.removeEventListener("abort", giveUp);
        underWay.delete(chunk.from);
        show();
      }
    };

    const running = new Set<Promise<void>>();
    try {
      let next = 0;
      while (next < chunks.length || running.size > 0) {
        while (
          next < chunks.length &&
          running.size < MAX_REQUESTS &&
          (running.size === 0 || chunks[next].to <= confirmed + AHEAD_BYTES)
        ) {
          const task: Promise<void> = one(chunks[next]).finally(() =>
            running.delete(task),
          );
          running.add(task);
          next += 1;
        }
        await Promise.race(running);
      }
    } finally {
      round.abort();
      await Promise.allSettled(running);
      signal?.removeEventListener("abort", stop);
    }
  }

  for (;;) {
    try {
      signal?.throwIfAborted();
      if (id && finishing) return await finish(id, finishing);
      const { data: start } = await api.post<StartAnswer>(
        "/uploads/start",
        {
          ...place,
          directory: options.directory,
          name: options.name,
          size: file.size,
          modified: file.lastModified,
          fingerprint,
        },
        { signal },
      );
      if (!start.resumable) return false;
      id = start.id;
      await send(start);
      signal?.throwIfAborted();
      return await finish(id, start.lease);
    } catch (error) {
      if (signal?.aborted) {
        if (id) await discard(id);
        throw error;
      }
      await recover(error);
    }
  }
}

export interface UnfinishedUpload {
  id: string;
  directory: string;
  name: string;
  size: number;
  modified: number;
  fingerprint: string;
  sent: number;
  updatedAt: string;
}

export async function listUnfinishedUploads(
  sessionId: string,
): Promise<UnfinishedUpload[]> {
  const { data } = await getFileManagerApiForSession(sessionId).get<{
    uploads: UnfinishedUpload[];
  }>("/uploads", { params: { sessionId } });
  return data.uploads;
}

export async function deleteUnfinishedUpload(
  sessionId: string,
  id: string,
): Promise<void> {
  await getFileManagerApiForSession(sessionId).delete(
    `/uploads/${encodeURIComponent(id)}`,
    { params: { sessionId } },
  );
}

/** Whether a picked file is the one an unfinished upload came from. */
export async function isSameFile(
  file: File,
  upload: UnfinishedUpload,
): Promise<boolean> {
  return (
    file.name === upload.name &&
    file.size === upload.size &&
    file.lastModified === upload.modified &&
    (await fingerprintOf(file)) === upload.fingerprint
  );
}

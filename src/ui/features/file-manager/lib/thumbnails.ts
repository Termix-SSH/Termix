import { base64ToBytes } from "@/lib/base64";
import { getFileManagerApiForSession } from "../api/client";
import { resolveFilePreviewKind } from "../file-preview-preload";
import type { FileItem } from "../host-types";
import { imageDimensions } from "./image-dimensions";

export const MAX_THUMBNAIL_BYTES = 5 * 1024 * 1024;
const MAX_THUMBNAIL_PIXELS = 50_000_000;
const THUMBNAIL_READS = 2;
/** Scrolling past a picture for less than this reads nothing. */
export const THUMBNAIL_SETTLE_MS = 150;
export const THUMBNAIL_CACHE_LIMIT = 600;
/** The longer side of the small picture, enough for a sharp screen. */
const THUMBNAIL_SIDE = 128;

export function canThumbnail(file: FileItem): boolean {
  return (
    file.type === "file" &&
    !!file.size &&
    file.size <= MAX_THUMBNAIL_BYTES &&
    resolveFilePreviewKind(file.name) === "image" &&
    !file.name.toLowerCase().endsWith(".svg")
  );
}

export function thumbnailKey(hostKey: string, file: FileItem): string {
  return JSON.stringify([
    hostKey,
    file.path,
    file.size,
    file.modifiedTimestamp ?? file.modified,
  ]);
}

// Object URLs by key, least recently used first. Null marks a file that
// can't be shown, so it is not read again.
const cache = new Map<string, string | null>();

export function cachedThumbnail(key: string): string | null | undefined {
  const url = cache.get(key);
  if (url !== undefined) {
    cache.delete(key);
    cache.set(key, url);
  }
  return url;
}

function drop(key: string): void {
  const url = cache.get(key);
  if (url) URL.revokeObjectURL(url);
  cache.delete(key);
}

export function storeThumbnail(key: string, url: string | null): void {
  drop(key);
  cache.set(key, url);
  for (const oldest of cache.keys()) {
    if (cache.size <= THUMBNAIL_CACHE_LIMIT) break;
    drop(oldest);
  }
}

export function clearThumbnails(): void {
  for (const key of [...cache.keys()]) drop(key);
}

window.addEventListener("termix:logout", clearThumbnails);

interface Task {
  run: (signal: AbortSignal) => Promise<void>;
  controller: AbortController;
}

const waiting: Task[] = [];
let running = 0;

function pump(): void {
  while (running < THUMBNAIL_READS) {
    const task = waiting.shift();
    if (!task) return;
    running += 1;
    void task
      .run(task.controller.signal)
      .catch(() => {})
      .finally(() => {
        running -= 1;
        pump();
      });
  }
}

/** Runs a few tasks at a time. The returned call takes this one back. */
export function queueThumbnail(run: Task["run"]): () => void {
  const task = { run, controller: new AbortController() };
  waiting.push(task);
  pump();
  return () => {
    task.controller.abort();
    const at = waiting.indexOf(task);
    if (at >= 0) waiting.splice(at, 1);
  };
}

/** A small copy of the picture, or null when it can't or shouldn't be shown. */
export async function shrinkPicture(bytes: Uint8Array): Promise<Blob | null> {
  if (bytes.length > MAX_THUMBNAIL_BYTES) return null;
  const size = imageDimensions(bytes);
  if (!size || size.width * size.height > MAX_THUMBNAIL_PIXELS) return null;
  const longer = Math.max(size.width, size.height);
  const bitmap = await createImageBitmap(
    new Blob([bytes as Uint8Array<ArrayBuffer>]),
    longer <= THUMBNAIL_SIDE
      ? {}
      : {
          [size.width >= size.height ? "resizeWidth" : "resizeHeight"]:
            THUMBNAIL_SIDE,
          resizeQuality: "medium",
        },
  );
  try {
    const scale = Math.min(
      1,
      THUMBNAIL_SIDE / Math.max(bitmap.width, bitmap.height),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")
      ?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.8),
    );
  } finally {
    bitmap.close();
  }
}

/**
 * Reads one picture and keeps its small copy. A read that fails or is stopped
 * stores nothing, so it is tried again the next time the file is shown.
 */
export async function loadThumbnail(
  sessionId: string,
  path: string,
  key: string,
  signal: AbortSignal,
): Promise<string | null> {
  const known = cachedThumbnail(key);
  if (known !== undefined) return known;
  // Not readSSHFile: that one keeps the whole file in memory.
  const { data } = await getFileManagerApiForSession(sessionId).get<{
    content: string;
    encoding: "base64" | "utf8";
  }>("/readFile", {
    params: { sessionId, path, preserveBytes: true },
    signal,
  });
  const bytes =
    data.encoding === "base64"
      ? base64ToBytes(data.content)
      : new TextEncoder().encode(data.content);
  const small = await shrinkPicture(bytes).catch(() => null);
  if (signal.aborted) return null;
  const url = small ? URL.createObjectURL(small) : null;
  storeThumbnail(key, url);
  return url;
}

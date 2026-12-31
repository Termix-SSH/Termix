import type { Readable } from "node:stream";
import { RemoteStopError } from "./limits.js";

export interface Count {
  bytes: number;
}

/** The same bytes, counted as they are taken. */
export async function* measured(
  source: Readable,
  count: Count,
): AsyncGenerator<Buffer> {
  for await (const chunk of source as AsyncIterable<Buffer>) {
    count.bytes += chunk.length;
    yield chunk;
  }
}

/** The server kept another number of bytes than it was sent. */
export function notWhole(): RemoteStopError {
  return new RemoteStopError(
    "The server did not keep the whole file, so the upload was undone",
  );
}

export function folderInTheWay(): RemoteStopError {
  return new RemoteStopError("A folder with that name is already there");
}

import { Readable } from "node:stream";
import { partPathFor } from "../part-name.js";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import { folderInTheWay, measured, notWhole, type Count } from "./measure.js";
import { davError, type DavClient, type DavEntry } from "./webdav-client.js";

/** Servers may copy a big file byte by byte before they answer. */
const COPY_TIMEOUT_MS = 10 * 60_000;

const good = (status: number) => status >= 200 && status < 300;

export interface DavUpload {
  client: DavClient;
  /** What is at a path, or null when nothing is. */
  look(path: string): Promise<DavEntry | null>;
  /** Nextcloud and ownCloud replace a file in one go and keep its versions. */
  replacesSafely: boolean;
}

/**
 * Has the server put a copy of the old file next to it. Null when the server
 * can't, like one that only allows PUT.
 */
async function keepCopy(
  { client, look }: DavUpload,
  path: string,
  old: DavEntry,
): Promise<string | null> {
  const copy = partPathFor(path);
  const drop = () => client.request("DELETE", copy).catch(() => {});
  let status: number;
  try {
    ({ status } = await client.request("COPY", path, {
      headers: { Destination: client.url(copy), Overwrite: "F" },
      timeoutMs: COPY_TIMEOUT_MS,
    }));
  } catch (error) {
    await drop();
    throw error;
  }
  if (status === 507) {
    await drop();
    throw new RemoteStopError("The server is out of space");
  }
  if (!good(status)) return null;
  const made = await look(copy);
  if (made && made.size === old.size) return copy;
  await drop();
  return null;
}

/** Undoes a broken upload. Refused ones changed nothing. */
async function putBack(
  { client, look }: DavUpload,
  path: string,
  old: DavEntry | null,
  copy: string | null,
  refused: boolean,
): Promise<void> {
  if (!old) {
    if (!refused && (await look(path))) await client.request("DELETE", path);
    return;
  }
  if (!copy) return;
  const now = refused ? await look(path) : null;
  if (now && now.size === old.size) {
    await client.request("DELETE", copy);
    return;
  }
  const { status } = await client.request("MOVE", copy, {
    headers: { Destination: client.url(path), Overwrite: "T" },
  });
  if (!good(status)) throw new Error(`HTTP ${status}`);
}

/**
 * Uploads a file with PUT, which keeps what the server knows about the old
 * one. Many servers write over the old file while the new one still comes in,
 * so a copy of it waits next to it until the new one is complete.
 */
export async function uploadDav(
  dav: DavUpload,
  source: Readable,
  path: string,
  overwrite: boolean,
): Promise<void> {
  const { client, look } = dav;
  const old = await look(path);
  if (old && !overwrite) throw new RemoteTakenError();
  if (old?.isDirectory) throw folderInTheWay();
  const copy =
    old && !dav.replacesSafely ? await keepCopy(dav, path, old) : null;
  const count: Count = { bytes: 0 };
  let refused = false;
  try {
    const { status } = await client.request("PUT", path, {
      headers: {
        "Content-Type": "application/octet-stream",
        ...(overwrite ? {} : { "If-None-Match": "*" }),
      },
      body: Readable.from(measured(source, count), { objectMode: false }),
    });
    if (!good(status)) {
      // A server that broke down may have written half of it.
      refused = status < 500;
      if (status === 412 && !overwrite) throw new RemoteTakenError();
      if (status === 507) {
        throw new RemoteStopError("The server is out of space");
      }
      throw davError(status, `write ${path}`);
    }
    const size = (await look(path))?.size;
    if (size !== undefined && size !== count.bytes) throw notWhole();
  } catch (error) {
    try {
      await putBack(dav, path, old, copy, refused);
    } catch {
      if (copy) {
        throw new RemoteStopError(
          `The upload failed. The old file is safe as ${copy}`,
        );
      }
    }
    throw error;
  }
  if (copy) await client.request("DELETE", copy).catch(() => {});
}

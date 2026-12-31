import { once } from "node:events";
import { posix } from "node:path";
import { Readable } from "node:stream";
import type { TLSSocket } from "node:tls";
import type { Client as FtpClient, FileInfo } from "basic-ftp";
import { partPathFor } from "../part-name.js";
import type { FtpConnections } from "./ftp-connections.js";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import { folderInTheWay, measured, notWhole, type Count } from "./measure.js";
import { parentOf } from "./types.js";

const MAX_LINKS = 8;

/** The code of a refusal by the server, or 0 for any other error. */
function ftpCode(error: unknown): number {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "number" ? code : 0;
}

/** The size, null when the server knows no such file, undefined when it has no SIZE. */
async function sizeOf(
  client: FtpClient,
  path: string,
): Promise<number | null | undefined> {
  try {
    return await client.size(path);
  } catch (error) {
    if (client.closed) throw error;
    return ftpCode(error) === 550 ? null : undefined;
  }
}

interface Found {
  /** From the listing. Missing when only SIZE knows the file. */
  row?: FileInfo;
}

/** What is at a path, looking at a link itself. Null when nothing is. */
async function lookUp(
  client: FtpClient,
  path: string,
  connections: FtpConnections,
): Promise<Found | null> {
  const size = await sizeOf(client, path);
  if (typeof size === "number") connections.sizeWorks = true;
  if (size === null && connections.sizeWorks) return null;
  let rows: FileInfo[];
  try {
    rows = await client.list(parentOf(path));
  } catch (error) {
    if (!ftpCode(error)) throw error;
    return typeof size === "number" ? {} : null;
  }
  const row = rows.find(({ name }) => name === posix.basename(path));
  if (row) return { row };
  if (typeof size === "number") return {};
  // Tries SIZE on a file that is there, so the next upload can skip the list.
  const other = rows.find(({ isFile }) => isFile);
  if (size === null && other) {
    const known = await sizeOf(client, posix.join(parentOf(path), other.name));
    connections.sizeWorks = typeof known === "number";
  }
  return null;
}

/** The file behind a link. Null when the listing does not lead to one. */
async function behindLinks(
  client: FtpClient,
  path: string,
  found: Found,
  connections: FtpConnections,
): Promise<{ path: string; row?: FileInfo } | null> {
  let at = { path, row: found.row };
  for (let hops = 0; hops < MAX_LINKS; hops++) {
    if (!at.row?.isSymbolicLink) return at;
    if (!at.row.link) return null;
    const next = posix.resolve(parentOf(at.path), at.row.link);
    const target = await lookUp(client, next, connections);
    if (!target || target.row?.isDirectory) return null;
    at = { path: next, row: target.row };
  }
  return null;
}

/**
 * basic-ftp starts sending while the TLS handshake still runs, and an empty
 * file would then close the connection in the middle of it.
 */
async function* afterHandshake(
  client: FtpClient,
  source: Readable,
  count: Count,
) {
  const socket = client.ftp.dataSocket as
    (TLSSocket & { secureConnecting?: boolean }) | undefined;
  if (socket?.secureConnecting) await once(socket, "secureConnect");
  yield* measured(source, count);
}

async function store(
  client: FtpClient,
  source: Readable,
  path: string,
  count: Count,
): Promise<void> {
  await client.uploadFrom(
    Readable.from(afterHandshake(client, source, count), { objectMode: false }),
    path,
  );
  const size = await sizeOf(client, path);
  if (typeof size === "number" && size !== count.bytes) throw notWhole();
}

/** What a broken upload may have left behind. */
interface Leftovers {
  part?: string;
  /** The old file, moved out of the way for servers that never replace one. */
  aside?: { from: string; to: string };
  /** A file that was not there before. */
  created?: string;
}

async function clean(client: FtpClient, left: Leftovers): Promise<void> {
  if (left.aside && typeof (await sizeOf(client, left.aside.to)) !== "number") {
    await client.rename(left.aside.from, left.aside.to).catch(() => {});
  }
  for (const path of [left.part, left.created]) {
    if (path) await client.remove(path, true);
  }
}

/** Puts a complete part file in the place of the old file. */
async function takePlace(
  client: FtpClient,
  part: string,
  target: { path: string; row?: FileInfo },
  left: Leftovers,
): Promise<void> {
  const mode = target.row?.permissions;
  if (mode) {
    await client.sendIgnoringError(
      `SITE CHMOD ${mode.user}${mode.group}${mode.world} ${part}`,
    );
  }
  try {
    await client.rename(part, target.path);
  } catch (error) {
    if (!ftpCode(error)) throw error;
    // Windows servers never rename over a file.
    const aside = partPathFor(target.path);
    left.aside = { from: aside, to: target.path };
    await client.rename(target.path, aside);
    await client.rename(part, target.path);
    left.aside = undefined;
    await client.remove(aside, true);
  }
  left.part = undefined;
}

async function place(
  client: FtpClient,
  connections: FtpConnections,
  source: Readable,
  path: string,
  overwrite: boolean,
  left: Leftovers,
): Promise<void> {
  // Stopped while it waited for a connection.
  if (source.destroyed) throw new Error("The upload was stopped");
  const count: Count = { bytes: 0 };
  const found = await lookUp(client, path, connections);
  if (found && !overwrite) throw new RemoteTakenError();
  if (found?.row?.isDirectory) throw folderInTheWay();
  if (!found) {
    try {
      return await store(client, source, path, count);
    } catch (error) {
      if (count.bytes > 0) left.created = path;
      throw error;
    }
  }
  const target = await behindLinks(client, path, found, connections);
  if (target) {
    const part = partPathFor(target.path);
    left.part = part;
    let refused = false;
    try {
      await store(client, source, part, count);
    } catch (error) {
      // The folder takes no new files, but the file itself may be writable.
      refused = count.bytes === 0 && [550, 553].includes(ftpCode(error));
      if (!refused) throw error;
      left.part = undefined;
    }
    if (!refused) return takePlace(client, part, target, left);
  }
  await store(client, source, path, count);
}

/**
 * Uploads a file. One that is there already is only replaced once the new one
 * is complete on the server.
 */
export async function uploadFtp(
  connections: FtpConnections,
  connect: () => Promise<FtpClient>,
  source: Readable,
  path: string,
  overwrite: boolean,
): Promise<void> {
  const left: Leftovers = {};
  try {
    await connections.transfer((client) =>
      place(client, connections, source, path, overwrite, left),
    );
  } catch (error) {
    if (left.part || left.aside || left.created) {
      // The one it broke on may be gone or still busy.
      const client = await connect().catch(() => null);
      if (client) await clean(client, left).catch(() => {});
      else await connections.call((main) => clean(main, left)).catch(() => {});
      client?.close();
    }
    if ([452, 552].includes(ftpCode(error))) {
      throw new RemoteStopError("The server is out of space");
    }
    throw error;
  }
}

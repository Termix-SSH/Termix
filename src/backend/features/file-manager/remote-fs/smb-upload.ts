import type { Readable } from "node:stream";
import { partPathFor } from "../part-name.js";
import { RemoteStopError, RemoteTakenError } from "./limits.js";
import { folderInTheWay, notWhole } from "./measure.js";
import type { SmbClient } from "./smb/client.js";
import { SmbStatusError, Status } from "./smb/wire.js";

const statusOf = (error: unknown) =>
  error instanceof SmbStatusError ? error.status : 0;

/** Says a full disk in our own words, so it reaches the user. */
function named(error: unknown): unknown {
  return statusOf(error) === Status.diskFull
    ? new RemoteStopError("The server is out of space")
    : error;
}

/** Writes a file that was not there, and removes it again when that breaks. */
async function create(
  client: SmbClient,
  share: string,
  path: string,
  source: Readable,
  then: () => Promise<void> = async () => {},
): Promise<void> {
  let made = false;
  try {
    const bytes = await client.upload(share, path, source, {
      exclusive: true,
      onOpen: () => (made = true),
    });
    if ((await client.stat(share, path)).size !== bytes) throw notWhole();
    await then();
  } catch (error) {
    if (made) await client.remove(share, path).catch(() => {});
    throw error;
  }
}

/**
 * Uploads a file. One that is there already is only replaced once the new one
 * is complete on the server, and hands its access rights on.
 */
export async function uploadSmb(
  client: SmbClient,
  { share, path }: { share: string; path: string },
  source: Readable,
  overwrite: boolean,
): Promise<void> {
  const old = await client.look(share, path);
  if (old && !overwrite) throw new RemoteTakenError();
  if (old?.isDirectory && !old.isLink) throw folderInTheWay();
  try {
    if (!old) return await create(client, share, path, source);
    // A link stays a link, so what it points at is written directly.
    if (!old.isLink) {
      const part = partPathFor(path.replaceAll("\\", "/")).replaceAll(
        "/",
        "\\",
      );
      let written = false;
      try {
        return await create(client, share, part, source, async () => {
          written = true;
          await client.copyAccess(share, path, part).catch(() => {});
          await client.rename(share, part, path, true);
        });
      } catch (error) {
        // The folder takes no new files, but the file itself may be writable.
        const refused = statusOf(error) === Status.accessDenied;
        if (!refused || written || source.readableDidRead) throw error;
      }
    }
    await client.upload(share, path, source);
  } catch (error) {
    if (statusOf(error) === Status.nameCollision) throw new RemoteTakenError();
    throw named(error);
  }
}

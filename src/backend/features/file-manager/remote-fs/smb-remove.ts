import { LIMITS, RemoteStopError } from "./limits.js";
import type { SmbClient } from "./smb/client.js";
import type { SmbEntry } from "./smb/listing.js";
import { SmbStatusError, Status } from "./smb/wire.js";

/**
 * Samba shows a link on the server as a plain folder, so walking into it would
 * delete what it points at. The file ids tell: the folder above a linked one is
 * not the one we came from.
 */
const linked = (above?: bigint, parent?: bigint) =>
  above !== undefined && parent !== undefined && above !== parent;

const looksLinked = (path: string) =>
  new RemoteStopError(
    `/${path.replaceAll("\\", "/")} looks like a link on the server, so it was not deleted. Delete it there`,
  );

/** Deletes a link itself. Older Samba servers refuse that. */
async function removeLink(
  client: SmbClient,
  share: string,
  path: string,
): Promise<void> {
  try {
    await client.remove(share, path);
  } catch (error) {
    if (error instanceof SmbStatusError && error.status === Status.notEmpty) {
      throw looksLinked(path);
    }
    throw error;
  }
}

async function removeTree(
  client: SmbClient,
  share: string,
  path: string,
  parent: bigint | undefined,
  depth: number,
): Promise<void> {
  if (depth > LIMITS.depth) {
    throw new RemoteStopError("The folders are nested too deep to delete");
  }
  const { entries, self, above } = await client.listIds(share, path);
  if (linked(above, parent)) return removeLink(client, share, path);
  for (const entry of entries) {
    const child = `${path}\\${entry.name}`;
    // A link is deleted itself, never what it points at.
    if (entry.isDirectory && !entry.isLink) {
      await removeTree(client, share, child, self, depth + 1);
    } else await client.remove(share, child);
  }
  await client.remove(share, path);
}

/**
 * Whether another name next to this one is the same folder, so one of the two
 * is a link and nothing says which.
 */
async function hasTwin(
  client: SmbClient,
  share: string,
  folder: string,
  name: string,
  entries: SmbEntry[],
): Promise<boolean> {
  const mine = entries.find(
    (entry) => entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (mine?.id === undefined) return false;
  for (const entry of entries) {
    if (entry === mine || entry.id !== mine.id) continue;
    const twin = folder ? `${folder}\\${entry.name}` : entry.name;
    if (!(await client.look(share, twin))?.isLink) return true;
  }
  return false;
}

/** Deletes a folder with what is in it, and never follows a link out of it. */
export async function removeSmbFolder(
  client: SmbClient,
  share: string,
  path: string,
): Promise<void> {
  if ((await client.look(share, path))?.isLink) {
    return client.remove(share, path);
  }
  const cut = path.lastIndexOf("\\");
  const folder = path.slice(0, Math.max(cut, 0));
  const name = path.slice(cut + 1);
  // Some logins may not list the folder above.
  const around = await client
    .listIds(share, folder)
    .catch(() => ({ entries: [], self: undefined }));
  if (await hasTwin(client, share, folder, name, around.entries)) {
    return removeLink(client, share, path);
  }
  await removeTree(client, share, path, around.self, 0);
}

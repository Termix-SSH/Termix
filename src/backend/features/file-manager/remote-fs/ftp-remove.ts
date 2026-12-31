import type { Client as FtpClient } from "basic-ftp";
import { LIMITS, RemoteStopError } from "./limits.js";
import { joinPath, parentOf } from "./types.js";

/** Quotes in a path come doubled in the answer to PWD. */
const here = async (client: FtpClient) =>
  (await client.pwd()).replaceAll('""', '"');

async function removeTree(
  client: FtpClient,
  parent: string,
  name: string,
  depth: number,
): Promise<void> {
  if (depth > LIMITS.depth) {
    throw new RemoteStopError("The folders are nested too deep to delete");
  }
  const folder = joinPath(parent, name);
  await client.cd(folder);
  if ((await here(client)) !== folder) {
    // A link the listing called a folder. It goes, what it points at stays.
    await client.cd(parent);
    await client.remove(name);
    return;
  }
  for (const row of await client.list()) {
    if (row.name === "." || row.name === "..") continue;
    if (!row.name || row.name.includes("/")) {
      throw new RemoteStopError("The server sent a name that makes no sense");
    }
    if (row.isDirectory && !row.isSymbolicLink) {
      await removeTree(client, folder, row.name, depth + 1);
      await client.cd(folder);
    } else await client.remove(row.name);
  }
  await client.cd(parent);
  await client.removeEmptyDir(name);
}

/** Deletes a folder with what is in it, and never follows a link out of it. */
export async function removeFtpFolder(
  client: FtpClient,
  path: string,
): Promise<void> {
  const start = await client.pwd();
  const name = path.slice(path.lastIndexOf("/") + 1);
  if (!name || name === "." || name === "..") {
    throw new RemoteStopError("The top folder stays");
  }
  await client.cd(parentOf(path));
  try {
    const parent = await here(client);
    const row = (await client.list()).find((entry) => entry.name === name);
    if (row && !row.isDirectory) await client.remove(name);
    else await removeTree(client, parent, name, 0);
  } finally {
    await client.cd(start).catch(() => {});
  }
}

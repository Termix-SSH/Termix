import type { SFTPWrapper } from "ssh2";
import { promisifySftpRmdir } from "./sftp-promisify.js";
import { deletePathSftp } from "./transfer-sftp-dir.js";

/** What a transfer put on the destination. Only this may be removed again. */
interface Made {
  /** Part files and archives nobody needs once the transfer ended. */
  parts: Set<string>;
  /** Files, links and whole folders that were not there before. */
  items: Set<string>;
  /** New folders. Removed only when nothing is left in them. */
  folders: Set<string>;
  /** Files that are complete, also those that replaced an old one. */
  placed: Set<string>;
}

const byTransfer = new Map<string, Made>();

export function madeBy(transferId: string): Made {
  let made = byTransfer.get(transferId);
  if (!made) {
    made = {
      parts: new Set(),
      items: new Set(),
      folders: new Set(),
      placed: new Set(),
    };
    byTransfer.set(transferId, made);
  }
  return made;
}

/** Call before a source is removed: from then on this is the only copy. */
export function keepMade(transferId: string): void {
  const { items, folders } = madeBy(transferId);
  items.clear();
  folders.clear();
}

export function forgetMade(transferId: string): void {
  byTransfer.delete(transferId);
}

/** True when a stopped transfer left files the person may want gone. */
export function leftSomething(transferId: string): boolean {
  const made = byTransfer.get(transferId);
  return !!made && made.parts.size + made.items.size + made.folders.size > 0;
}

export async function removeMade(
  sftp: SFTPWrapper,
  transferId: string,
  what: "parts" | "all",
): Promise<{ removedPaths: string[]; failedPaths: string[] }> {
  const made = madeBy(transferId);
  const removedPaths: string[] = [];
  const failedPaths: string[] = [];
  const remove = async (
    from: Set<string>,
    paths: string[],
    run: (path: string) => Promise<void>,
  ) => {
    for (const path of paths) {
      try {
        await run(path);
        from.delete(path);
        removedPaths.push(path);
      } catch {
        failedPaths.push(path);
      }
    }
  };
  const wipe = (path: string) => deletePathSftp(sftp, path);
  await remove(made.parts, [...made.parts], wipe);
  if (what === "all") {
    await remove(made.items, [...made.items], wipe);
    await remove(made.folders, [...made.folders].reverse(), (path) =>
      promisifySftpRmdir(sftp, path),
    );
    made.placed.clear();
  }
  return { removedPaths, failedPaths };
}

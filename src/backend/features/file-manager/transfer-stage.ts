import { randomUUID } from "node:crypto";
import { promisifySftpMkdir } from "./sftp-promisify.js";
import { dirname, isAtOrBelow } from "./transfer-paths.js";
import { madeBy } from "./transfer-made.js";
import {
  sameShape,
  scanSource,
  type TransferRoot,
  type TransferScan,
} from "./transfer-scan.js";
import {
  openTransferSides,
  type TransferReconnectContext,
} from "./transfer-sessions.js";
import { deletePathSftp } from "./transfer-sftp-dir.js";
import { throwIfCancelled } from "./transfer-state.js";
import { trimEnd } from "./trim.js";
import { lstatOrNull, renameToFree } from "./upload-parts.js";

/** One copy job: what goes where, and what was there when it began. */
export interface TransferPlan {
  reconnect: TransferReconnectContext;
  roots: TransferRoot[];
  scan: TransferScan;
  /** The folder on the destination that the picked items go into. */
  folder: string;
}

interface Stage {
  files: string;
  archive: string;
  /** Where the copy of something in the source is. */
  at: (sourcePath: string) => string;
}

/**
 * Tar and rsync write on their own, so they fill a hidden folder beside the
 * destination. What is in it is compared and only then gets its real name.
 */
export async function throughStage(
  { reconnect, roots, scan, folder }: TransferPlan,
  fill: (stage: Stage) => Promise<void>,
): Promise<void> {
  const { transferId } = reconnect;
  const { parts, items } = madeBy(transferId);
  const stage = `${trimEnd(folder)}/.${randomUUID()}.termix-part`;
  const files = `${stage}/files`;
  const at = (sourcePath: string) => {
    const root = roots.find((one) => isAtOrBelow(sourcePath, one.sourcePath));
    const above = root ? dirname(root.sourcePath) : "";
    return `${files}/${sourcePath.slice(trimEnd(above).length + 1)}`;
  };
  const { destSftp: before } = await openTransferSides(reconnect);
  await promisifySftpMkdir(before, stage, 0o700);
  parts.add(stage);
  await promisifySftpMkdir(before, files, 0o700);
  await fill({ files, archive: `${stage}/archive.tar.gz`, at });

  throwIfCancelled(transferId);
  const { destSftp } = await openTransferSides(reconnect);
  const arrived = await scanSource(
    destSftp,
    roots.map(({ sourcePath, destPath }) => ({
      sourcePath: at(sourcePath),
      destPath,
    })),
    () => throwIfCancelled(transferId),
  );
  if (!sameShape(scan, arrived))
    throw new Error("Not everything arrived on the destination");
  for (const { sourcePath, destPath } of roots) {
    await renameToFree(destSftp, at(sourcePath), destPath);
    items.add(destPath);
  }
  await deletePathSftp(destSftp, stage);
  parts.delete(stage);
}

/**
 * Whole folders can only be put in place when nothing is there yet, and tar
 * and rsync would treat picked links and devices in their own way.
 */
export async function canStage(
  destSftp: import("ssh2").SFTPWrapper,
  roots: TransferRoot[],
  scan: TransferScan,
): Promise<boolean> {
  if (scan.linkedRoots.size > 0) return false;
  if (scan.entries.some(({ kind }) => kind === "other")) return false;
  for (const { destPath } of roots)
    if (await lstatOrNull(destSftp, destPath)) return false;
  return true;
}

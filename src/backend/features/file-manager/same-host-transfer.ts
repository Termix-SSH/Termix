import { jobs } from "../../jobs/jobs.js";
import { buildTransferCommand } from "./operation-commands.js";
import { execBuffer, getSessionSftp, type SSHSession } from "./session.js";
import { promisifySftpRename } from "./sftp-promisify.js";
import { trimEnd } from "./trim.js";

interface TransferItem {
  source: string;
  name: string;
  overwrite: boolean;
}

export function validTransferItems(input: unknown): input is TransferItem[] {
  return (
    Array.isArray(input) &&
    input.length > 0 &&
    input.length <= 100_000 &&
    input.every(
      (item) =>
        item &&
        typeof item.source === "string" &&
        item.source &&
        !item.source.includes("\0") &&
        typeof item.name === "string" &&
        item.name &&
        !/[/\0]/.test(item.name) &&
        item.name !== "." &&
        item.name !== ".." &&
        typeof item.overwrite === "boolean",
    )
  );
}

async function transferOne(
  session: SSHSession,
  operation: "copy" | "move",
  item: TransferItem,
  target: string,
) {
  if (operation === "move" && !item.overwrite) {
    try {
      await promisifySftpRename(
        await getSessionSftp(session),
        item.source,
        target,
      );
      return true;
    } catch {
      // Cross-filesystem moves need the shell fallback.
    }
  }
  const command = buildTransferCommand(
    operation,
    item.source,
    target,
    item.overwrite,
  );
  const result = await execBuffer(session, command);
  return (
    result.code === 0 &&
    result.stdout.toString().trim() ===
      (operation === "copy" ? "COPY_SUCCESS" : "SUCCESS")
  );
}

export async function transferOnHost(
  session: SSHSession,
  ownerId: string,
  operation: "copy" | "move",
  directory: string,
  items: TransferItem[],
) {
  let stopped = false;
  const job = jobs.start({
    ownerId,
    featureId: "file-manager",
    kind: "file-" + operation,
    title: {
      key:
        operation === "copy"
          ? "jobs.title.copyingItems"
          : "jobs.title.movingItems",
      params: { count: items.length },
    },
    hostIds: session.hostId ? [session.hostId] : [],
    stop: () => {
      stopped = true;
    },
  });
  const results: boolean[] = [];
  session.activeOperations++;
  try {
    const base = trimEnd(directory);
    for (const item of items) {
      if (stopped) break;
      results.push(
        await transferOne(
          session,
          operation,
          item,
          base + "/" + item.name,
        ).catch(() => false),
      );
      job.update({
        progress: { done: results.length, total: items.length, unit: "items" },
        percent: (100 * results.length) / items.length,
      });
    }
    if (stopped) job.stopped();
    else if (results.includes(false))
      job.fail({
        key: "jobs.detail.partial",
        params: { count: results.filter((ok) => !ok).length },
      });
    else job.done();
    return results;
  } finally {
    session.activeOperations--;
  }
}

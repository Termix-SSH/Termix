import { randomUUID } from "node:crypto";
import path from "node:path";
import {
  execBuffer,
  execWithSudo,
  getSessionSftp,
  isSftpUnavailable,
  SHELL_PATH_MISMATCH,
  type SSHSession,
} from "./session.js";
import { promisifySftpUnlink } from "./sftp-promisify.js";
import { trimEnd } from "./trim.js";
import { removeTree } from "./trash-service.js";
import { buildDeleteCommand } from "./operation-commands.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import { shellQuote } from "../../../types/shell-quote.js";

type RemoveItem = { path: string; isDirectory: boolean };
type RemoveResult = {
  path: string;
  error?: string;
  needsSudo?: boolean;
};

// One shell command removes many paths; keep each under typical exec limits.
const MAX_SCRIPT_CHARS = 16_000;
const WINDOWS_CONCURRENCY = 4;

/** Refuses roots, empty paths and any . or .. segment: a batch rm -rf must never reach them. */
export function isRemovablePath(itemPath: string): boolean {
  const slashed = itemPath.replace(/\\/g, "/");
  if (slashed.split("/").some((s) => s === "." || s === "..")) return false;
  const normalized = path.posix.normalize(slashed);
  return (
    normalized !== "." &&
    normalized !== "/" &&
    !/^\/?[A-Za-z]:\/?$/.test(normalized)
  );
}

async function runPosixGroup(
  session: SSHSession,
  group: RemoveItem[],
  useSudo: boolean,
): Promise<Map<number, "OK" | "FAIL" | "DENIED" | "MISMATCH">> {
  // The nonce keeps file names or error text from forging a status line, and
  // rm's own stderr is captured so only these markers reach stdout.
  const nonce = randomUUID();
  const script = group
    .map((item, i) => {
      const rm = item.isDirectory ? "rm -rf --" : "rm -f --";
      return `e=$(LC_ALL=C ${rm} ${shellQuote(item.path)} 2>&1) && echo "${nonce} OK ${i}" || { if printf %s "$e" | grep -q ": Permission denied$"; then echo "${nonce} DENIED ${i}"; else echo "${nonce} FAIL ${i}"; fi; }`;
    })
    .join("; ");
  const command = `sh -c ${shellQuote(script)}`;
  const result = useSudo
    ? await execWithSudo(session, command, session.sudoPassword!)
    : await execBuffer(session, command);
  if (result.stderr === SHELL_PATH_MISMATCH)
    return new Map(group.map((_, index) => [index, "MISMATCH"] as const));
  const status = new Map<number, "OK" | "FAIL" | "DENIED">();
  const re = new RegExp(`^${nonce} (OK|FAIL|DENIED) (\\d+)$`, "gm");
  for (const m of result.stdout.toString().matchAll(re))
    if (!status.has(Number(m[2])))
      status.set(Number(m[2]), m[1] as "OK" | "FAIL" | "DENIED");
  return status;
}

/** Permanently removes paths with per-path results. */
export async function removePermanently(
  session: SSHSession,
  requested: RemoveItem[],
  shouldStop: () => boolean = () => false,
): Promise<RemoveResult[]> {
  const results: RemoveResult[] = requested.map((x) => ({ path: x.path }));
  // With a slash at the end a link would be followed.
  const items = requested.map((x) => ({ ...x, path: trimEnd(x.path) }));
  const posix: number[] = [];
  const windows: number[] = [];
  items.forEach((x, i) => {
    if (!isRemovablePath(x.path))
      results[i].error = "This path cannot be deleted";
    else (isWindowsSftpPath(x.path) ? windows : posix).push(i);
  });

  if (!posix.length && !windows.length) return results;

  let sftp: Awaited<ReturnType<typeof getSessionSftp>>;
  try {
    sftp = await getSessionSftp(session);
  } catch (error) {
    if (!isSftpUnavailable(error) || session.usedSftp) throw error;
    return removeThroughShell(
      session,
      items,
      results,
      posix,
      windows,
      shouldStop,
    );
  }

  const pending = [...posix, ...windows];
  const denied: number[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(16, pending.length) }, async () => {
      while (next < pending.length) {
        const index = pending[next++];
        if (shouldStop()) {
          results[index].error = "Cancelled";
          continue;
        }
        try {
          const item = items[index];
          if (item.isDirectory) await removeTree(sftp, item.path, shouldStop);
          else await promisifySftpUnlink(sftp, item.path);
        } catch (error) {
          if (shouldStop()) {
            results[index].error = "Cancelled";
            continue;
          }
          const code = (error as { code?: number })?.code;
          if (code === 2) continue;
          if (
            code === 3 &&
            session.sudoPassword &&
            !isWindowsSftpPath(items[index].path)
          ) {
            denied.push(index);
            continue;
          }
          results[index].error =
            code === 3 ? "Permission denied" : "Delete failed";
          if (code === 3 && !isWindowsSftpPath(items[index].path)) {
            results[index].needsSudo = true;
          }
        }
      }
    }),
  );
  if (denied.length) {
    if (shouldStop()) {
      for (const index of denied) results[index].error = "Cancelled";
    } else {
      await removeThroughShell(
        session,
        items,
        results,
        denied,
        [],
        shouldStop,
        true,
      );
    }
  }
  return results;
}

async function removeThroughShell(
  session: SSHSession,
  items: RemoveItem[],
  results: RemoveResult[],
  posix: number[],
  windows: number[],
  shouldStop: () => boolean,
  sudoOnly = false,
): Promise<RemoveResult[]> {
  const groups: number[][] = [];
  let current: number[] = [];
  let size = 0;
  for (const i of posix) {
    const cost = items[i].path.length * 2 + 120;
    if (current.length > 0 && size + cost > MAX_SCRIPT_CHARS) {
      groups.push(current);
      current = [];
      size = 0;
    }
    current.push(i);
    size += cost;
  }
  if (current.length > 0) groups.push(current);

  for (const group of groups) {
    if (shouldStop()) {
      for (const i of group) results[i].error = "Cancelled";
      continue;
    }
    const status = await runPosixGroup(
      session,
      group.map((i) => items[i]),
      sudoOnly,
    );
    // Only paths rm said were denied are retried with sudo, never other failures.
    const denied: number[] = [];
    group.forEach((i, k) => {
      const s = status.get(k);
      if (s === "OK") return;
      if (s === "DENIED" && !sudoOnly) denied.push(i);
      else
        results[i].error =
          s === "MISMATCH" ? SHELL_PATH_MISMATCH : "Delete failed";
    });
    if (denied.length > 0 && session.sudoPassword && shouldStop()) {
      for (const i of denied) results[i].error = "Cancelled";
    } else if (denied.length > 0 && session.sudoPassword) {
      const retry = await runPosixGroup(
        session,
        denied.map((i) => items[i]),
        true,
      );
      denied.forEach((i, k) => {
        const status = retry.get(k);
        if (status !== "OK")
          results[i].error =
            status === "MISMATCH" ? SHELL_PATH_MISMATCH : "Delete failed";
      });
    } else {
      for (const i of denied) {
        results[i].error = "Permission denied";
        results[i].needsSudo = true;
      }
    }
  }

  let next = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(WINDOWS_CONCURRENCY, windows.length) },
      async () => {
        while (next < windows.length) {
          const i = windows[next++];
          if (shouldStop()) {
            results[i].error = "Cancelled";
            continue;
          }
          const { commandWithSuccess } = buildDeleteCommand(
            items[i].path,
            items[i].isDirectory,
          );
          const result = await execBuffer(session, commandWithSuccess);
          if (!result.stdout.toString().includes("SUCCESS"))
            results[i].error = result.stderr.trim() || "Delete failed";
        }
      },
    ),
  );
  return results;
}

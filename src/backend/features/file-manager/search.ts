/** Searching a folder and everything in it, as a task. */
import path from "node:path";
import { powerShellCommand } from "../../hosts/commands.js";
import {
  isWindowsSftpPath,
  sftpPathToLocalPath,
} from "../shared/sftp-paths.js";
import {
  NoShellError,
  runStreamCommand,
  runStreamScript,
} from "./run-script.js";
import {
  contentSearchWork,
  nameSearchWork,
  SearchRecords,
  stoppableScript,
  windowsSearchScript,
  type SearchMode,
  type SearchRecord,
} from "./search-scripts.js";
import type { SSHSession } from "./session.js";
import type { TaskHandle } from "./tasks.js";

const MAX_RESULTS = 1000;
const MAX_WALK_FOLDERS = 5000;

export interface SearchRequest {
  root: string;
  query: string;
  mode: SearchMode;
}

/** Null when the request is fine, else why it is not. */
export function searchProblem(body: {
  path?: unknown;
  query?: unknown;
  mode?: unknown;
}): string | null {
  const { path: root, query, mode } = body;
  if (mode !== "names" && mode !== "contents") return "Unknown search mode";
  if (
    typeof root !== "string" ||
    !(root.startsWith("/") || isWindowsSftpPath(root)) ||
    root.includes("\0")
  )
    return "A full folder path is required";
  if (/^\/(proc|sys)(\/|$)/.test(path.posix.normalize(root)))
    return "/proc and /sys are not searched";
  if (
    typeof query !== "string" ||
    query.length === 0 ||
    query.length > 200 ||
    /[\0\r\n]/.test(query)
  )
    return "A search text of up to 200 characters is required";
  return null;
}

export function cleanRoot(root: string): string {
  return root.replace(/(?!^)(?<!(?!^)\/)\/+$/, "");
}

/** Counts results in and says when there is no room for more. */
function collector(task: TaskHandle) {
  let count = 0;
  return (record: SearchRecord): boolean => {
    if (count >= MAX_RESULTS) return false;
    count++;
    task.emit(
      { ...record },
      (record.path.length + (record.text?.length ?? 0)) * 2 + 100,
    );
    return true;
  };
}

/** `C:\a\b` in the same shape as the folder that was searched. */
function toSftpPath(local: string, root: string): string {
  const slashes = local.replace(/\\/g, "/");
  return root.startsWith("/") ? `/${slashes}` : slashes;
}

export async function searchOnHost(
  session: SSHSession,
  task: TaskHandle,
  { root, query, mode }: SearchRequest,
): Promise<void> {
  const records = new SearchRecords();
  const add = collector(task);
  let truncated = false;
  const windows = isWindowsSftpPath(root);
  const onData = (chunk: Buffer) => {
    records.push(chunk, (record) => {
      if (windows) record.path = toSftpPath(record.path, root);
      else record.path = path.posix.normalize(record.path);
      if (record.path === root) return;
      if (!add(record)) truncated = true;
    });
    return records.done || truncated;
  };

  session.activeOperations++;
  try {
    const options = { signal: task.signal, onData };
    const { stderr } = windows
      ? await runStreamCommand(
          session,
          powerShellCommand(
            windowsSearchScript(sftpPathToLocalPath(root), query, mode),
          ),
          "",
          options,
        )
      : await runStreamScript(
          session,
          stoppableScript(
            mode === "names"
              ? nameSearchWork(root, query)
              : contentSearchWork(root, query),
          ),
          options,
        );
    if (records.sudoRefused) return task.finish({ error: "sudo" });
    if (!records.done && !truncated && !task.signal.aborted) {
      return task.finish({ error: "failed" });
    }
    task.finish({ truncated, skipped: stderr.trim().length > 0 });
  } catch (error) {
    if (!(error instanceof NoShellError)) throw error;
    task.finish({ error: "noShell" });
  } finally {
    session.activeOperations--;
  }
}

export interface WalkEntry {
  name: string;
  type: "file" | "directory" | "link";
}

/**
 * Name search for a connection that runs no commands: lists one folder after
 * another. Links are not followed.
 */
export async function searchByWalking(
  task: TaskHandle,
  list: (folder: string) => Promise<WalkEntry[]>,
  root: string,
  query: string,
): Promise<void> {
  const add = collector(task);
  const wanted = query.toLowerCase();
  const folders = [root];
  let skipped = false;
  for (let index = 0; index < folders.length; index++) {
    if (task.signal.aborted) return;
    if (index >= MAX_WALK_FOLDERS) {
      return task.finish({ truncated: true, skipped });
    }
    let entries: WalkEntry[];
    try {
      entries = await list(folders[index]);
    } catch (error) {
      if (index === 0) throw error;
      skipped = true;
      continue;
    }
    for (const entry of entries) {
      if (entry.name === "." || entry.name === "..") continue;
      const full = path.posix.join(folders[index], entry.name);
      if (entry.type === "directory") folders.push(full);
      if (!entry.name.toLowerCase().includes(wanted)) continue;
      const kind = entry.type;
      if (!add({ kind, path: full })) {
        return task.finish({ truncated: true, skipped });
      }
    }
  }
  task.finish({ skipped });
}

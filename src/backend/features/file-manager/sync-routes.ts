/** What a folder sync asks a host: its file tree, and hashes of some files. */
import type { Express, Request, Response } from "express";
import type { FileEntry, SFTPWrapper } from "ssh2";
import {
  MAX_HASH_FILES,
  MAX_HASH_PATH_BYTES,
  type SyncEntryType,
} from "../../../types/folder-sync.js";
import { shellQuote } from "../../../types/shell-quote.js";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import type { FeatureContext } from "../types.js";
import type { SessionLookup } from "./open-session.js";
import { checksumOverSftp } from "./checksum.js";
import { readDirectory } from "./read-directory.js";
import { NoShellError, runStreamScript } from "./run-script.js";
import { stoppableScript } from "./search-scripts.js";
import { getSessionSftp, sftpWithin, type SSHSession } from "./session.js";
import {
  ignoreProblem,
  TooManyFilesError,
  walkTree,
  type FoundEntry,
} from "./sync-tree.js";
import { usableSession } from "./task-routes.js";
import type { HostTasks, TaskHandle } from "./tasks.js";

const SFTP_CALL_TIMEOUT_MS = 30_000;
const ENTRIES_PER_EVENT = 500;

const isFullPath = (value: unknown): value is string =>
  typeof value === "string" &&
  (value.startsWith("/") || isWindowsSftpPath(value)) &&
  !value.includes("\0");

function typeOf(mode: number): SyncEntryType {
  switch (mode & 0o170000) {
    case 0o040000:
      return "folder";
    case 0o120000:
      return "link";
    case 0o100000:
      return "file";
    default:
      return "other";
  }
}

function listOverSftp(sftp: SFTPWrapper, root: string) {
  const base = root === "/" ? "" : root.replace(/(?<!\/)\/+$/, "");
  return (folder: string) =>
    sftpWithin(
      new Promise<FoundEntry[]>((resolve, reject) => {
        readDirectory(
          sftp,
          folder ? `${base}/${folder}` : base || "/",
          (error, entries: FileEntry[]) => {
            if (error) return reject(error);
            resolve(
              entries.map(({ filename, attrs }) => ({
                name: filename,
                type: typeOf(attrs.mode),
                size: attrs.size,
                modified: attrs.mtime * 1000,
              })),
            );
          },
          () => {},
        );
      }),
      SFTP_CALL_TIMEOUT_MS,
      "Folder listing",
    );
}

/**
 * Prints "<index> <sha256>" per file and "-" for one it can't read, so no
 * name shows up in the output. NOTOOL when the host has nothing that hashes.
 */
function hashWork(files: string[]): string {
  return `if command -v sha256sum >/dev/null 2>&1; then termix_sum() { sha256sum; }
elif command -v shasum >/dev/null 2>&1; then termix_sum() { shasum -a 256; }
elif command -v sha256 >/dev/null 2>&1; then termix_sum() { sha256 -q; }
elif command -v openssl >/dev/null 2>&1; then termix_sum() { openssl dgst -sha256 -r; }
else printf 'NOTOOL\\nEND\\n'; return
fi
termix_one() {
  if [ -f "$2" ] && [ -r "$2" ]; then
    termix_h=$(termix_sum < "$2" 2>/dev/null)
    printf '%s %s\\n' "$1" "\${termix_h%% *}"
  else printf '%s -\\n' "$1"; fi
}
${files.map((file, index) => `termix_one ${index} ${shellQuote(file)}`).join("\n")}
printf 'END\\n'`;
}

/** Hashes with the host's own tool. False when it has none. */
async function hashOnHost(
  session: SSHSession,
  task: TaskHandle,
  files: string[],
): Promise<boolean> {
  let rest = "";
  let answer: "tool" | "none" | null = null;
  try {
    await runStreamScript(session, stoppableScript(hashWork(files)), {
      signal: task.signal,
      // Files are read as the person who logged in, like the copy itself.
      sudo: false,
      onData: (chunk) => {
        const lines = (rest + chunk.toString("utf8")).split("\n");
        rest = lines.pop()!;
        for (const line of lines) {
          if (line === "NOTOOL") answer = "none";
          else if (line === "END") {
            answer ??= "tool";
            return true;
          }
          const match = /^(\d+) ([0-9a-f]{64}|-)$/i.exec(line);
          if (!match) continue;
          const hash = match[2] === "-" ? null : match[2].toLowerCase();
          task.emit({ kind: "hash", index: Number(match[1]), hash });
        }
      },
    });
  } catch (error) {
    if (error instanceof NoShellError) return false;
    throw error;
  }
  if (task.signal.aborted) return true;
  if (answer === null) throw new Error("The hash script did not finish");
  return answer === "tool";
}

export function registerSyncRoutes(
  app: Express,
  deps: {
    ctx: FeatureContext;
    sshSessions: SessionLookup;
    tasks: HostTasks;
  },
): void {
  const { ctx, tasks } = deps;

  const run = (
    req: Request,
    res: Response,
    session: SSHSession,
    work: (task: TaskHandle) => Promise<void>,
  ) => {
    const taskId = tasks.start(
      ctx.currentActor()!,
      req.body.sessionId,
      async (task) => {
        session.activeOperations++;
        try {
          await work(task);
        } finally {
          session.activeOperations--;
        }
      },
    );
    res.json({ taskId });
  };

  /**
   * @openapi
   * /plugin-api/file-manager/listTree:
   *   post:
   *     summary: List a folder and everything in it for a folder sync
   *     description: Walks the folder over SFTP and gives the type, size and time of each entry. Links are listed and not followed. Results are read with tasks/poll. Needs view access on a shared host.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               path: { type: string }
   *               ignore: { type: array, items: { type: string }, description: Ignore patterns. }
   *     responses:
   *       200: { description: The id of the task. }
   *       400: { description: Bad session, folder or patterns. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/listTree", async (req, res) => {
    const session = await usableSession(deps, req, res);
    if (!session) return;
    const root = req.body?.path;
    if (!isFullPath(root))
      return res.status(400).json({ error: "A full folder path is required" });
    const ignore = req.body?.ignore ?? [];
    const problem = ignoreProblem(ignore);
    if (problem) return res.status(400).json({ error: problem });

    run(req, res, session, async (task) => {
      let sftp: SFTPWrapper;
      try {
        sftp = await getSessionSftp(session);
      } catch {
        return task.finish({ error: "noSftp" });
      }
      try {
        const side = await walkTree(
          {
            root,
            windows: isWindowsSftpPath(root),
            list: listOverSftp(sftp, root),
            isSame: (_original, swapped) =>
              sftpWithin(
                new Promise<boolean>((resolve) =>
                  sftp.lstat(swapped, (error) => resolve(!error)),
                ),
                SFTP_CALL_TIMEOUT_MS,
                "SFTP request",
              ),
          },
          ignore,
          task.signal,
          async (entries) => {
            for (let i = 0; i < entries.length; i += ENTRIES_PER_EVENT) {
              await task.room();
              const part = entries.slice(i, i + ENTRIES_PER_EVENT);
              const size = part.reduce((n, e) => n + e.path.length * 2, 0);
              task.emit(
                { kind: "entries", entries: part },
                size + part.length * 100,
              );
            }
          },
        );
        task.emit({ kind: "side", ...side });
      } catch (error) {
        if (error instanceof TooManyFilesError)
          return task.finish({ error: "tooMany" });
        throw error;
      }
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/hashFiles:
   *   post:
   *     summary: SHA-256 of several files, for a folder sync
   *     description: Up to 500 files. The host's own tool is used when it has one, else the files are read over SFTP. Results are read with tasks/poll. Needs view access on a shared host.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId: { type: string }
   *               paths: { type: array, items: { type: string } }
   *     responses:
   *       200: { description: The id of the task. }
   *       400: { description: Bad session or paths. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/hashFiles", async (req, res) => {
    const session = await usableSession(deps, req, res);
    if (!session) return;
    const files = req.body?.paths;
    if (
      !Array.isArray(files) ||
      files.length === 0 ||
      files.length > MAX_HASH_FILES ||
      !files.every(isFullPath) ||
      Buffer.byteLength(files.join("")) > MAX_HASH_PATH_BYTES * 2
    )
      return res.status(400).json({ error: "Full file paths are required" });

    run(req, res, session, async (task) => {
      const windows = files.some((file) => isWindowsSftpPath(file));
      if (!windows && (await hashOnHost(session, task, files))) return;
      const sftp = await getSessionSftp(session);
      for (const [index, file] of files.entries()) {
        if (task.signal.aborted) return;
        const hash = await checksumOverSftp(
          sftp,
          file,
          "sha256",
          task.signal,
          () => {},
        ).catch(() => null);
        task.emit({ kind: "hash", index, hash });
      }
    });
  });
}

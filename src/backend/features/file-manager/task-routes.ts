/**
 * Searching and following: the routes that start a task and the two that
 * read its results and stop it, for every kind of connection.
 */
import type { Express, Request, Response } from "express";
import type { SFTPWrapper, Stats } from "ssh2";
import { isWindowsSftpPath } from "../shared/sftp-paths.js";
import type { FeatureContext } from "../types.js";
import { followOnHost, type FollowSource } from "./follow.js";
import { allowedOnHost } from "./host-access.js";
import { readDirectory } from "./read-directory.js";
import {
  cleanRoot,
  searchByWalking,
  searchOnHost,
  searchProblem,
  type WalkEntry,
} from "./search.js";
import { getSessionSftp, sftpWithin, type SSHSession } from "./session.js";
import type { HostTasks } from "./tasks.js";

const POLL_WAIT_MS = 10_000;
const SFTP_CALL_TIMEOUT_MS = 30_000;

function listOverSftp(sftp: SFTPWrapper) {
  return (folder: string) =>
    sftpWithin(
      new Promise<WalkEntry[]>((resolve, reject) => {
        readDirectory(
          sftp,
          folder,
          (error, entries) => {
            if (error) return reject(error);
            resolve(
              entries.map(({ filename, attrs }) => ({
                name: filename,
                type:
                  (attrs.mode & 0o170000) === 0o040000
                    ? "directory"
                    : (attrs.mode & 0o170000) === 0o120000
                      ? "link"
                      : "file",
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

function followOverSftp(sftp: SFTPWrapper, file: string): FollowSource {
  const source: FollowSource = {
    size: () =>
      sftpWithin(
        new Promise<number>((resolve, reject) => {
          sftp.stat(file, (error: Error | undefined, stats: Stats) =>
            error ? reject(error) : resolve(stats.size),
          );
        }),
        SFTP_CALL_TIMEOUT_MS,
        "SFTP request",
      ),
    read: (start, end) =>
      sftpWithin(
        new Promise<Buffer>((resolve, reject) => {
          if (end <= start) return resolve(Buffer.alloc(0));
          const chunks: Buffer[] = [];
          sftp
            .createReadStream(file, { start, end: end - 1 })
            .on("data", (chunk: Buffer) => chunks.push(chunk))
            .on("error", reject)
            .on("end", () => resolve(Buffer.concat(chunks)));
        }),
        SFTP_CALL_TIMEOUT_MS,
        "SFTP read",
      ),
  };
  return { ...source, head: (length) => source.read(0, length) };
}

/** The session a request names, once its host may be read. Else it answered. */
export async function usableSession(
  {
    ctx,
    sshSessions,
  }: { ctx: FeatureContext; sshSessions: Record<string, SSHSession> },
  req: Request,
  res: Response,
): Promise<SSHSession | null> {
  const sessionId = String(req.body?.sessionId ?? "");
  const session = sshSessions[sessionId];
  if (!sessionId || !session?.isConnected) {
    res.status(400).json({ error: "SSH connection not established" });
    return null;
  }
  if (!(await allowedOnHost(ctx, session.hostId, "view", res))) return null;
  session.lastActive = Date.now();
  return session;
}

export function registerTaskRoutes(
  app: Express,
  {
    ctx,
    sshSessions,
    tasks,
  }: {
    ctx: FeatureContext;
    sshSessions: Record<string, SSHSession>;
    tasks: HostTasks;
  },
): void {
  const usable = (req: Request, res: Response) =>
    usableSession({ ctx, sshSessions }, req, res);

  /**
   * @openapi
   * /plugin-api/file-manager/search:
   *   post:
   *     summary: Search a folder and its subfolders
   *     description: Searches names, or the text inside files, with find and grep on the host. A host without commands is walked over SFTP and only names are searched. Results are read with tasks/poll. Needs view access on a shared host.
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
   *               query: { type: string }
   *               mode: { type: string, enum: [names, contents] }
   *     responses:
   *       200: { description: The id of the search task. }
   *       400: { description: Bad session, folder or search text. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/search", async (req, res) => {
    const session = await usable(req, res);
    if (!session) return;
    const problem = searchProblem(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const request = {
      root: cleanRoot(req.body.path),
      query: req.body.query as string,
      mode: req.body.mode as "names" | "contents",
    };
    const taskId = tasks.start(
      ctx.currentActor()!,
      req.body.sessionId,
      async (task) => {
        let noShell = false;
        await searchOnHost(
          session,
          {
            signal: task.signal,
            emit: task.emit,
            room: task.room,
            finish: (end) => {
              // Without commands, names can still be found folder by folder.
              if (end?.error === "noShell" && request.mode === "names") {
                noShell = true;
              } else task.finish(end);
            },
          },
          request,
        );
        if (!noShell) return;
        await searchByWalking(
          task,
          listOverSftp(await getSessionSftp(session)),
          request.root,
          request.query,
        );
      },
    );
    res.json({ taskId });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/follow:
   *   post:
   *     summary: Follow a growing file
   *     description: Starts tail -F on the host, or checks the size over SFTP when the host runs no commands. New text is read with tasks/poll. Needs view access on a shared host.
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
   *     responses:
   *       200: { description: The id of the follow task. }
   *       400: { description: Bad session or path. }
   *       403: { description: Session or host access denied. }
   */
  app.post("/follow", async (req, res) => {
    const session = await usable(req, res);
    if (!session) return;
    const file = req.body?.path;
    if (
      typeof file !== "string" ||
      !(file.startsWith("/") || isWindowsSftpPath(file)) ||
      file.includes("\0")
    ) {
      return res.status(400).json({ error: "A full file path is required" });
    }
    const taskId = tasks.start(
      ctx.currentActor()!,
      req.body.sessionId,
      (task) =>
        followOnHost(session, task, file, async () =>
          followOverSftp(await getSessionSftp(session), file),
        ),
    );
    res.json({ taskId });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/tasks/poll:
   *   post:
   *     summary: Read the new results of a search or follow task
   *     description: Waits up to ten seconds for something new. A task nobody polls is stopped.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               taskId: { type: string }
   *               after: { type: integer, description: The cursor of the last answer. }
   *     responses:
   *       200: { description: Events, the next cursor and whether it is done. }
   *       404: { description: No such task. }
   */
  app.post("/tasks/poll", async (req, res) => {
    const after = Number(req.body?.after ?? 0);
    const userId = ctx.currentActor()!;
    const taskId = String(req.body?.taskId ?? "");
    const session = sshSessions[tasks.sessionOf(userId, taskId) ?? ""];
    if (session) session.lastActive = Date.now();
    const page = await tasks.poll(
      userId,
      taskId,
      Number.isInteger(after) && after > 0 ? after : 0,
      POLL_WAIT_MS,
    );
    if (!page) return res.status(404).json({ error: "No such task" });
    res.json(page);
  });

  /**
   * @openapi
   * /plugin-api/file-manager/tasks/stop:
   *   post:
   *     summary: Stop a search or follow task and its process on the host
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               taskId: { type: string }
   *     responses:
   *       200: { description: Whether there was a task to stop. }
   */
  app.post("/tasks/stop", (req, res) => {
    const stopped = tasks.stop(
      ctx.currentActor()!,
      String(req.body?.taskId ?? ""),
    );
    res.json({ stopped });
  });
}

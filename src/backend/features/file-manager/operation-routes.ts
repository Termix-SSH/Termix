import { transferOnHost, validTransferItems } from "./same-host-transfer.js";
import { jobs } from "../../jobs/jobs.js";
import type { Express, Request, Response } from "express";
import type { PluginContext } from "../../plugins/sdk/backend.js";
import type { SFTPWrapper } from "ssh2";
import {
  execChannel,
  ensureSessionAlive,
  getSessionSftp,
  isSftpUnavailable,
  markSessionLost,
  SessionLostError,
  SftpTimeoutError,
  type SSHSession,
} from "./session.js";
import {
  promisifySftpClose,
  promisifySftpOpen,
  promisifySftpRename,
  SFTP_OPEN_CREATE,
} from "./sftp-promisify.js";
import { ensureDirectoryTreeSftp } from "./transfer-sftp-dir.js";
import { assertNoLinksBelow, UploadGuardError } from "./upload-guard.js";
import { buildTransferCommand } from "./operation-commands.js";
import { removePermanently } from "./permanent-delete.js";
import {
  emptyTrash,
  listTrash,
  moveToTrash,
  moveManyToTrash,
  permanentlyDeleteTrashItem,
  restoreTrashItem,
} from "./trash-service.js";
import { sendRemoteFailure } from "./error-message.js";
import { escapeSingleQuoted } from "../../../types/shell-quote.js";

type FileOperationRoutesDeps = {
  ctx: PluginContext;
  sshSessions: Record<string, SSHSession>;
  verifySessionOwnership: (session: SSHSession, userId: string) => boolean;
};

const TRASH_RETENTION_DAYS_KEY = "trashRetentionDays";

const TRASH_PURGE_INTERVAL_MS = 60 * 60 * 1000;
// 100 moves in flight finished with no failures on the test host; 16 leaves
// headroom for servers that cap in-flight SFTP requests.
const TRASH_BATCH_CONCURRENCY = 16;
const MAX_TRASH_BATCH = 500;
const CANCELLED_OP_TTL_MS = 10 * 60 * 1000;

export function registerFileOperationRoutes(
  app: Express,
  { ctx, sshSessions, verifySessionOwnership }: FileOperationRoutesDeps,
): void {
  // Trash retention is an install-wide admin setting, not a per-host check.
  const canManageRetention = () => ctx.rbac.has("admin.settings.manage");
  const getTrashRetentionDays = async (): Promise<number> => {
    try {
      const value = Number(await ctx.settings.get(TRASH_RETENTION_DAYS_KEY));
      return Number.isInteger(value) && value >= 1 && value <= 3650 ? value : 7;
    } catch {
      return 7;
    }
  };

  // Deleting used to purge expired trash first, reading every trash entry
  // before answering. Do it after the response, at most hourly per session.
  const lastPurge = new WeakMap<SSHSession, number>();
  // Delete operations the user cancelled: batches still queued stop starting
  // items, so Cancel does not leave hundreds of requests running.
  const cancelledOps = new Map<string, number>();
  const opKey = (session: SSHSession, req: Request) => {
    const opId = req.body?.opId;
    return typeof opId === "string" && opId
      ? `${session.userId}:${req.body?.sessionId}:${opId}`
      : null;
  };
  /** Answers a request whose session's transport is gone. True when it did. */
  const answerIfSessionLost = (
    session: SSHSession,
    error: unknown,
    res: Response,
  ): boolean => {
    if (error instanceof SftpTimeoutError) markSessionLost(session);
    else if (!(error instanceof SessionLostError)) return false;
    res.status(400).json({
      error: "SSH connection not established",
      disconnected: true,
    });
    return true;
  };
  const purgeExpiredTrash = (session: SSHSession, sftp: SFTPWrapper) => {
    const now = Date.now();
    if (now - (lastPurge.get(session) ?? 0) < TRASH_PURGE_INTERVAL_MS) return;
    lastPurge.set(session, now);
    void getTrashRetentionDays()
      .then((days) => listTrash(sftp, days))
      .catch((error) =>
        ctx.log.warn(
          `Could not purge expired trash: ${(error as Error).message}`,
        ),
      );
  };

  async function ownedSession(
    req: Request,
    res: Response,
  ): Promise<SSHSession | null> {
    const sessionId = String(req.body?.sessionId ?? req.query?.sessionId ?? "");
    const session = sshSessions[sessionId];
    if (!sessionId || !session?.isConnected) {
      res.status(400).json({ error: "SSH connection not established" });
      return null;
    }
    if (!verifySessionOwnership(session, ctx.currentActor()!)) {
      res.status(403).json({ error: "Session access denied" });
      return null;
    }
    session.lastActive = Date.now();
    return session;
  }

  /**
   * @openapi
   * /plugin-api/file-manager/transferItems:
   *   post:
   *     summary: Copy or move a batch within a host
   *     description: Applies the chosen names and overwrite choices in order. Work continues if the client disconnects.
   *     tags: [File Manager]
   *     responses:
   *       200: { description: Success flags in request order. }
   *       400: { description: Invalid session or transfer plan. }
   *       403: { description: Session access denied. }
   */
  app.post("/transferItems", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    const { operation, directory, items } = req.body;
    if (
      (operation !== "copy" && operation !== "move") ||
      typeof directory !== "string" ||
      !directory ||
      directory.includes("\0") ||
      !validTransferItems(items)
    )
      return res.status(400).json({ error: "Invalid transfer plan" });
    const results = await transferOnHost(
      session,
      ctx.currentActor()!,
      operation,
      directory,
      items,
    );
    return res.json({ results });
  });
  /**
   * @openapi
   * /plugin-api/file-manager/trash:
   *   get:
   *     summary: List items in the host's Termix trash
   *     tags: [File Manager]
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Trashed items, the retention in days and whether the caller may change it. }
   *       400: { description: The session is not connected. }
   *       403: { description: The session belongs to someone else. }
   */
  app.get("/trash", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    try {
      const retentionDays = await getTrashRetentionDays();
      res.json({
        items: await listTrash(await getSessionSftp(session), retentionDays),
        retentionDays,
        canManageRetention: await canManageRetention(),
      });
    } catch (error) {
      ctx.log.error("Failed to list trash", error as Error);
      sendRemoteFailure(res, "Failed to list trash", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/trash/{id}/restore:
   *   post:
   *     summary: Restore a trashed item to where it was
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: The restored path. }
   *       409: { description: Something already exists at the original path. }
   */
  app.post("/trash/:id/restore", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    try {
      res.json({
        item: await restoreTrashItem(
          await getSessionSftp(session),
          req.params.id,
        ),
      });
    } catch (error) {
      const message = (error as Error).message;
      res
        .status(message.includes("already exists") ? 409 : 500)
        .json({ error: message });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/trash/{id}:
   *   delete:
   *     summary: Delete a trashed item for good
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema: { type: string }
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: Deleted. }
   *       500: { description: The delete failed on the host. }
   */
  app.delete("/trash/:id", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    try {
      await permanentlyDeleteTrashItem(
        await getSessionSftp(session),
        req.params.id,
      );
      res.json({ success: true });
    } catch (error) {
      sendRemoteFailure(res, "Failed to delete from trash", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/trash:
   *   delete:
   *     summary: Empty the host's Termix trash
   *     tags: [File Manager]
   *     parameters:
   *       - in: query
   *         name: sessionId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: How many items were deleted. }
   *       500: { description: The delete failed on the host. }
   */
  app.delete("/trash", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    try {
      res.json({ deleted: await emptyTrash(await getSessionSftp(session)) });
    } catch (error) {
      sendRemoteFailure(res, "Failed to empty trash", error);
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/trash-retention:
   *   put:
   *     summary: Set how long trashed items are kept (admin only)
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [retentionDays]
   *             properties:
   *               retentionDays: { type: integer, minimum: 1, maximum: 3650 }
   *     responses:
   *       200: { description: The new retention. }
   *       400: { description: Out of range. }
   *       403: { description: Admin access required. }
   */
  app.put("/trash-retention", async (req, res) => {
    if (!(await canManageRetention())) {
      return res.status(403).json({ error: "Admin access required" });
    }
    const retentionDays = Number(req.body?.retentionDays);
    if (
      !Number.isInteger(retentionDays) ||
      retentionDays < 1 ||
      retentionDays > 3650
    ) {
      return res
        .status(400)
        .json({ error: "Retention must be between 1 and 3650 days" });
    }
    await ctx.settings.set(TRASH_RETENTION_DAYS_KEY, String(retentionDays));
    return res.json({ retentionDays });
  });
  /**
   * @openapi
   * /plugin-api/file-manager/createFile:
   *   post:
   *     summary: Create a file
   *     description: Creates an empty file on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               fileName:
   *                 type: string
   *     responses:
   *       200:
   *         description: File created successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Failed to create file.
   */
  app.post("/createFile", async (req, res) => {
    const { sessionId, path: filePath, fileName } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof filePath !== "string" ||
      !filePath ||
      typeof fileName !== "string" ||
      !fileName ||
      fileName === "." ||
      fileName === ".." ||
      /[/\0]/.test(fileName)
    ) {
      return res.status(400).json({ error: "File path and name are required" });
    }

    sshConn.lastActive = Date.now();

    const fullPath = filePath.endsWith("/")
      ? filePath + fileName
      : filePath + "/" + fileName;
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(sshConn);
      sftpOpened = true;
      const handle = await promisifySftpOpen(
        sftp,
        fullPath,
        SFTP_OPEN_CREATE,
        0o666,
      );
      await promisifySftpClose(sftp, handle);
      return res.json({
        message: "File created successfully",
        path: fullPath,
        toast: { type: "success", message: `File created: ${fullPath}` },
      });
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
      if (sftpOpened || sshConn.usedSftp || !isSftpUnavailable(error)) {
        const denied = (error as { code?: number })?.code === 3;
        return res.status(denied ? 403 : 409).json({
          error: denied ? "Permission denied" : "Failed to create file",
        });
      }
    }
    const escapedPath = escapeSingleQuoted(fullPath);

    const createCommand = `touch -- '${escapedPath}' && echo "SUCCESS" && exit 0`;

    execChannel(sshConn, createCommand, (err, stream) => {
      if (err) {
        ctx.log.error("SSH createFile error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to create file", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied creating file: ${fullPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot create file ${fullPath}. Check directory permissions.`,
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        if (outputData.includes("SUCCESS")) {
          if (!res.headersSent) {
            res.json({
              message: "File created successfully",
              path: fullPath,
              toast: { type: "success", message: `File created: ${fullPath}` },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH createFile command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(500).json({
              error: `Command failed: ${errorData}`,
              toast: {
                type: "error",
                message: `File creation failed: ${errorData}`,
              },
            });
          }
          return;
        }

        if (!res.headersSent) {
          res.json({
            message: "File created successfully",
            path: fullPath,
            toast: { type: "success", message: `File created: ${fullPath}` },
          });
        }
      });

      stream.on("error", (streamErr) => {
        ctx.log.error("SSH createFile stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/createFolder:
   *   post:
   *     summary: Create a folder
   *     description: Creates a new folder on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               folderName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Folder created successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Failed to create folder.
   */
  app.post("/createFolder", async (req, res) => {
    const { sessionId, path: folderPath, folderName, uploadRoot } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (!folderPath || !folderName) {
      return res
        .status(400)
        .json({ error: "Folder path and name are required" });
    }

    sshConn.lastActive = Date.now();

    const fullPath = folderPath.endsWith("/")
      ? folderPath + folderName
      : folderPath + "/" + folderName;
    ctx.log.info(`Creating directory: ${sessionId} (${fullPath})`);
    try {
      const sftp = await getSessionSftp(sshConn);
      if (typeof uploadRoot === "string" && uploadRoot) {
        await assertNoLinksBelow(sftp, uploadRoot, fullPath, "directory");
      }
      await ensureDirectoryTreeSftp(sftp, fullPath);
      res.json({
        message: "Folder created successfully",
        path: fullPath,
        toast: { type: "success", message: `Folder created: ${fullPath}` },
      });
    } catch (error) {
      if (error instanceof UploadGuardError) {
        return res.status(400).json({ error: error.message });
      }
      ctx.log.error("SFTP createFolder failed", error as Error);
      const code = (error as { code?: string | number }).code;
      res.status(code === 3 || code === "EACCES" ? 403 : 500).json({
        error: (error as Error).message,
      });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/deleteItem:
   *   delete:
   *     summary: Delete a file or directory
   *     description: Deletes a file or directory on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               path:
   *                 type: string
   *               isDirectory:
   *                 type: boolean
   *     responses:
   *       200:
   *         description: Item deleted successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Failed to delete item.
   */
  app.delete("/deleteItem", async (req, res) => {
    const { sessionId, path: itemPath, isDirectory, permanent } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (typeof itemPath !== "string" || !itemPath) {
      return res.status(400).json({ error: "Item path is required" });
    }

    ctx.log.info(
      `Deleting item: ${sessionId} (${itemPath}, type=${isDirectory ? "directory" : "file"})`,
    );
    sshConn.lastActive = Date.now();

    try {
      await ensureSessionAlive(sshConn);
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
    }

    if (!permanent) {
      try {
        const sftp = await getSessionSftp(sshConn);
        const item = await moveToTrash(sftp, itemPath);
        purgeExpiredTrash(sshConn, sftp);
        ctx.log.info(
          `Item moved to trash: ${sessionId} (${itemPath}, trashId=${item.id})`,
        );
        return res.json({
          message: "Item moved to trash",
          path: itemPath,
          trashItem: item,
        });
      } catch (error) {
        ctx.log.error(
          `Failed to move item to trash: ${sessionId} (${itemPath})`,
          error as Error,
        );
        if (answerIfSessionLost(sshConn, error, res)) return;
        return res.status(409).json({
          error: (error as Error).message,
          trashUnavailable: true,
        });
      }
    }

    try {
      const [result] = await removePermanently(sshConn, [
        { path: itemPath, isDirectory: Boolean(isDirectory) },
      ]);
      if (result.error) {
        return res.status(result.needsSudo ? 403 : 409).json({
          error: result.error,
          needsSudo: result.needsSudo,
        });
      }
      return res.json({
        message: "Item deleted successfully",
        path: itemPath,
        toast: {
          type: "success",
          message: `${isDirectory ? "Directory" : "File"} deleted: ${itemPath}`,
        },
      });
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
      return res.status(409).json({ error: (error as Error).message });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/deleteItems:
   *   post:
   *     summary: Move many files or directories to the trash
   *     description: Moves up to 500 paths per call (100,000 with background set to true), or deletes them permanently when permanent is true. Each path succeeds or fails on its own and is reported in results.
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: Per-path results, in request order. }
   *       400: { description: Bad session or paths. }
   *       403: { description: The session belongs to someone else. }
   */
  app.post("/deleteItems", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    const asJob = req.body?.background === true;
    const limit = asJob ? 100_000 : MAX_TRASH_BATCH;
    const paths: unknown = req.body?.paths;
    if (
      !Array.isArray(paths) ||
      paths.length === 0 ||
      paths.length > limit ||
      !paths.every((p) => typeof p === "string" && p)
    ) {
      return res.status(400).json({
        error: `paths must be 1 to ${limit} non-empty strings`,
      });
    }
    const unique = [...new Set(paths as string[])];
    const key = opKey(session, req);
    const shouldStop = () => (key ? cancelledOps.has(key) : false);
    const dirs = new Set<unknown>(
      Array.isArray(req.body?.directories) ? req.body.directories : [],
    );
    ctx.log.info(
      `Deleting ${unique.length} item(s): ${req.body?.sessionId} (permanent=${req.body?.permanent === true})`,
    );
    try {
      await ensureSessionAlive(session);
    } catch (error) {
      if (answerIfSessionLost(session, error, res)) return;
    }
    const permanent = req.body?.permanent === true;
    let stopped = false;
    const job = asJob
      ? jobs.start({
          ownerId: ctx.currentActor()!,
          featureId: "file-manager",
          kind: "file-delete",
          hostIds: session.hostId ? [session.hostId] : [],
          title: {
            key: permanent ? "jobs.title.deleting" : "jobs.title.trashing",
            params: { count: unique.length },
          },
          stop: () => {
            stopped = true;
          },
        })
      : null;
    session.activeOperations++;
    try {
      const sftp = permanent ? null : await getSessionSftp(session);
      const results: Array<{
        path: string;
        error?: string;
        needsSudo?: boolean;
      }> = [];
      for (let index = 0; index < unique.length; index += MAX_TRASH_BATCH) {
        const batch = unique.slice(index, index + MAX_TRASH_BATCH);
        const cancelled = () => stopped || shouldStop();
        const items = sftp
          ? await moveManyToTrash(
              sftp,
              batch,
              TRASH_BATCH_CONCURRENCY,
              cancelled,
            )
          : await removePermanently(
              session,
              batch.map((path) => ({ path, isDirectory: dirs.has(path) })),
              cancelled,
            );
        results.push(...items);
        job?.update({
          progress: {
            done: results.length,
            total: unique.length,
            unit: "items",
          },
          percent: (100 * results.length) / unique.length,
        });
      }
      if (sftp) purgeExpiredTrash(session, sftp);
      if (stopped || shouldStop()) job?.stopped();
      else if (results.some((item) => item.error))
        job?.fail({ key: "jobs.detail.deleteFailed" });
      else job?.done();
      res.json({ results, cancelled: stopped || shouldStop() });
    } catch (error) {
      job?.fail({ key: "jobs.detail.deleteFailed" });
      if (answerIfSessionLost(session, error, res)) return;
      if (permanent) {
        ctx.log.warn(`Permanent delete failed: ${(error as Error).message}`);
        res.status(409).json({ error: "Permanent delete failed" });
      } else
        res
          .status(409)
          .json({ error: (error as Error).message, trashUnavailable: true });
    } finally {
      session.activeOperations--;
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/deleteItems/cancel:
   *   post:
   *     summary: Stop a bulk delete from starting more items
   *     tags:
   *       - File Manager
   *     responses:
   *       200: { description: The operation will start no further items. }
   *       400: { description: Bad session or operation id. }
   *       403: { description: The session belongs to someone else. }
   */
  app.post("/deleteItems/cancel", async (req, res) => {
    const session = await ownedSession(req, res);
    if (!session) return;
    const key = opKey(session, req);
    if (!key) return res.status(400).json({ error: "opId is required" });
    const now = Date.now();
    for (const [k, at] of cancelledOps)
      if (now - at > CANCELLED_OP_TTL_MS) cancelledOps.delete(k);
    cancelledOps.set(key, now);
    res.json({ ok: true });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/renameItem:
   *   put:
   *     summary: Rename a file or directory
   *     description: Renames a file or directory on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               oldPath:
   *                 type: string
   *               newName:
   *                 type: string
   *     responses:
   *       200:
   *         description: Item renamed successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       500:
   *         description: Failed to rename item.
   */
  app.put("/renameItem", async (req, res) => {
    const { sessionId, oldPath, newName } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof oldPath !== "string" ||
      !oldPath ||
      typeof newName !== "string" ||
      !newName ||
      newName === "." ||
      newName === ".." ||
      /[/\0]/.test(newName)
    ) {
      return res
        .status(400)
        .json({ error: "Old path and new name are required" });
    }

    sshConn.lastActive = Date.now();

    const oldDir = oldPath.substring(0, oldPath.lastIndexOf("/") + 1);
    const newPath = oldDir + newName;
    ctx.log.info(`Renaming item: ${sessionId} (${oldPath} -> ${newPath})`);
    let sftpOpened = false;
    try {
      const sftp = await getSessionSftp(sshConn);
      sftpOpened = true;
      await promisifySftpRename(sftp, oldPath, newPath);
      return res.json({
        message: "Item renamed successfully",
        oldPath,
        newPath,
        toast: {
          type: "success",
          message: `Item renamed: ${oldPath} -> ${newPath}`,
        },
      });
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
      if (sftpOpened || sshConn.usedSftp || !isSftpUnavailable(error)) {
        const denied = (error as { code?: number })?.code === 3;
        return res.status(denied ? 403 : 409).json({
          error: denied ? "Permission denied" : "Failed to rename item",
        });
      }
    }
    const escapedOldPath = escapeSingleQuoted(oldPath);
    const escapedNewPath = escapeSingleQuoted(newPath);

    const renameCommand = `mv '${escapedOldPath}' '${escapedNewPath}' && echo "SUCCESS" && exit 0`;

    execChannel(sshConn, renameCommand, (err, stream) => {
      if (err) {
        ctx.log.error("SSH renameItem error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to rename", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied renaming: ${oldPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot rename ${oldPath}. Check file permissions.`,
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        if (outputData.includes("SUCCESS")) {
          ctx.log.info(
            `Item renamed successfully: ${sessionId} (${oldPath} -> ${newPath})`,
          );
          if (!res.headersSent) {
            res.json({
              message: "Item renamed successfully",
              oldPath,
              newPath,
              toast: {
                type: "success",
                message: `Item renamed: ${oldPath} -> ${newPath}`,
              },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH renameItem command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(500).json({
              error: `Command failed: ${errorData}`,
              toast: { type: "error", message: `Rename failed: ${errorData}` },
            });
          }
          return;
        }

        ctx.log.info(
          `Item renamed successfully: ${sessionId} (${oldPath} -> ${newPath})`,
        );
        if (!res.headersSent) {
          res.json({
            message: "Item renamed successfully",
            oldPath,
            newPath,
            toast: {
              type: "success",
              message: `Item renamed: ${oldPath} -> ${newPath}`,
            },
          });
        }
      });

      stream.on("error", (streamErr) => {
        ctx.log.error("SSH renameItem stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/moveItem:
   *   put:
   *     summary: Move a file or directory
   *     description: Moves a file or directory on the remote host.
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               sessionId:
   *                 type: string
   *               oldPath:
   *                 type: string
   *               newPath:
   *                 type: string
   *     responses:
   *       200:
   *         description: Item moved successfully.
   *       400:
   *         description: Missing required parameters or SSH connection not established.
   *       403:
   *         description: Permission denied.
   *       408:
   *         description: Move operation timed out.
   *       500:
   *         description: Failed to move item.
   */
  app.put("/moveItem", async (req, res) => {
    const { sessionId, oldPath, newPath, overwrite } = req.body;
    const sshConn = sshSessions[sessionId];
    const userId = ctx.currentActor()!;

    if (!sessionId) {
      return res.status(400).json({ error: "Session ID is required" });
    }

    if (!sshConn?.isConnected) {
      return res.status(400).json({ error: "SSH connection not established" });
    }

    if (!verifySessionOwnership(sshConn, userId)) {
      return res.status(403).json({ error: "Session access denied" });
    }

    if (
      typeof oldPath !== "string" ||
      !oldPath ||
      typeof newPath !== "string" ||
      !newPath
    ) {
      return res
        .status(400)
        .json({ error: "Old path and new path are required" });
    }

    sshConn.lastActive = Date.now();

    if (overwrite !== true) {
      try {
        const sftp = await getSessionSftp(sshConn);
        await promisifySftpRename(sftp, oldPath, newPath);
        return res.json({
          message: "Item moved successfully",
          oldPath,
          newPath,
          toast: {
            type: "success",
            message: `Item moved: ${oldPath} -> ${newPath}`,
          },
        });
      } catch (error) {
        if (answerIfSessionLost(sshConn, error, res)) return;
        // Cross-filesystem moves may need the guarded shell implementation.
      }
    }

    const moveCommand = buildTransferCommand(
      "move",
      oldPath,
      newPath,
      overwrite === true,
    );

    const commandTimeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(408).json({
          error: "Move operation timed out. SSH connection may be unstable.",
          toast: {
            type: "error",
            message:
              "Move operation timed out. SSH connection may be unstable.",
          },
        });
      }
    }, 60000);

    execChannel(sshConn, moveCommand, (err, stream) => {
      if (err) {
        clearTimeout(commandTimeout);
        ctx.log.error("SSH moveItem error:", err);
        if (!res.headersSent) {
          return sendRemoteFailure(res, "Failed to move", err);
        }
        return;
      }

      let outputData = "";
      let errorData = "";

      stream.on("data", (chunk: Buffer) => {
        outputData += chunk.toString();
      });

      stream.stderr.on("data", (chunk: Buffer) => {
        errorData += chunk.toString();

        if (chunk.toString().includes("Permission denied")) {
          ctx.log.error(`Permission denied moving: ${oldPath}`);
          if (!res.headersSent) {
            return res.status(403).json({
              error: `Permission denied: Cannot move ${oldPath}. Check file permissions.`,
              toast: {
                type: "error",
                message: `Permission denied: Cannot move ${oldPath}. Check file permissions.`,
              },
            });
          }
          return;
        }
      });

      stream.on("close", (code) => {
        clearTimeout(commandTimeout);
        if (outputData.includes("SUCCESS")) {
          if (!res.headersSent) {
            res.json({
              message: "Item moved successfully",
              oldPath,
              newPath,
              toast: {
                type: "success",
                message: `Item moved: ${oldPath} -> ${newPath}`,
              },
            });
          }
          return;
        }

        if (code !== 0) {
          ctx.log.error(
            `SSH moveItem command failed with code ${code}: ${errorData.replace(/\n/g, " ").trim()}`,
          );
          if (!res.headersSent) {
            return res.status(500).json({
              error: `Command failed: ${errorData}`,
              toast: { type: "error", message: `Move failed: ${errorData}` },
            });
          }
          return;
        }

        if (!res.headersSent) {
          res.json({
            message: "Item moved successfully",
            oldPath,
            newPath,
            toast: {
              type: "success",
              message: `Item moved: ${oldPath} -> ${newPath}`,
            },
          });
        }
      });

      stream.on("error", (streamErr) => {
        clearTimeout(commandTimeout);
        ctx.log.error("SSH moveItem stream error:", streamErr);
        if (!res.headersSent) {
          sendRemoteFailure(res, "Stream error", streamErr);
        }
      });
    });
  });
}

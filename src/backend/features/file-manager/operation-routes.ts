import { transferOnHost, validTransferItems } from "./same-host-transfer.js";
import { jobs } from "../../jobs/jobs.js";
import type { Express, Request, Response } from "express";
import type { SFTPWrapper } from "ssh2";
import {
  ensureSessionAlive,
  getSessionSftp,
  markSessionLost,
  SessionLostError,
  SftpTimeoutError,
  type SSHSession,
} from "./session.js";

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
import type { FeatureContext } from "../types.js";

import { registerFileEntryRoutes } from "./entry-routes.js";
import { ExpiringMap } from "../../utils/expiring-map.js";

type FileOperationRoutesDeps = {
  ctx: FeatureContext;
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
  const cancelledOps = new ExpiringMap<true>(CANCELLED_OP_TTL_MS);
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
      if (message.includes("already exists"))
        return res.status(409).json({ error: message });
      sendRemoteFailure(res, "Failed to restore from trash", error);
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
  registerFileEntryRoutes(app, {
    ctx,
    sshSessions,
    verifySessionOwnership,
    answerIfSessionLost,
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
    const shouldStop = () => (key ? cancelledOps.get(key) === true : false);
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
    cancelledOps.set(key, true);
    res.json({ ok: true });
  });
}

import { transferOnHost, validTransferItems } from "./same-host-transfer.js";
import type { Express, Request, Response } from "express";
import {
  ensureSessionAlive,
  getSessionSftp,
  markSessionLost,
  SessionLostError,
  SftpTimeoutError,
  type SSHSession,
} from "./session.js";

import { removePermanently } from "./permanent-delete.js";
import { deleteItems, readDeletePlan } from "./delete-items.js";
import { purgeExpiredTrash } from "./trash-retention.js";
import { registerTrashRoutes } from "./trash-routes.js";
import { moveToTrash } from "./trash-service.js";
import { registerFileEntryRoutes } from "./entry-routes.js";
import { ExpiringMap } from "../../utils/expiring-map.js";
import { openSession, type SessionDeps } from "./open-session.js";

const CANCELLED_OP_TTL_MS = 10 * 60 * 1000;

export function registerFileOperationRoutes(
  app: Express,
  deps: SessionDeps,
): void {
  const { ctx } = deps;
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
  const ownedSession = (req: Request, res: Response) =>
    openSession(deps, req.body?.sessionId ?? req.query?.sessionId, res);

  /**
   * @openapi
   * /plugin-api/file-manager/transferItems:
   *   post:
   *     summary: Copy or move a batch within a host
   *     description: Applies the chosen names and overwrite choices in order. Work continues if the client disconnects.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, operation, directory, items]
   *             properties:
   *               sessionId:
   *                 type: string
   *               operation:
   *                 type: string
   *                 enum: [copy, move]
   *               directory:
   *                 type: string
   *                 description: Where the items go
   *               items:
   *                 type: array
   *                 items:
   *                   type: object
   *     responses:
   *       200: { description: Success flags in request order. }
   *       400: { description: Invalid session or transfer plan. }
   */
  app.post("/transferItems", async (req, res) => {
    const session = ownedSession(req, res);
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
  registerTrashRoutes(app, deps);
  registerFileEntryRoutes(app, { ...deps, answerIfSessionLost });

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
   *       409:
   *         description: The trash cannot take this item. Send permanent to delete it for good.
   *       500:
   *         description: Failed to delete item.
   */
  app.delete("/deleteItem", async (req, res) => {
    const { sessionId, path: itemPath, isDirectory, permanent } = req.body;
    const sshConn = openSession(deps, sessionId, res);
    if (!sshConn) return;
    if (typeof itemPath !== "string" || !itemPath) {
      return res.status(400).json({ error: "Item path is required" });
    }

    ctx.log.info(
      `Deleting item: ${sessionId} (${itemPath}, type=${isDirectory ? "directory" : "file"})`,
    );

    try {
      await ensureSessionAlive(sshConn);
    } catch (error) {
      if (answerIfSessionLost(sshConn, error, res)) return;
    }

    if (!permanent) {
      try {
        const sftp = await getSessionSftp(sshConn);
        const item = await moveToTrash(sftp, itemPath);
        purgeExpiredTrash(ctx, sshConn, sftp);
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
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sessionId, paths]
   *             properties:
   *               sessionId:
   *                 type: string
   *               paths:
   *                 type: array
   *                 items:
   *                   type: string
   *               directories:
   *                 type: array
   *                 items:
   *                   type: string
   *                 description: Which of the paths are folders
   *               permanent:
   *                 type: boolean
   *               background:
   *                 type: boolean
   *                 description: Run as a job and return at once
   *     responses:
   *       200: { description: Per-path results, in request order. }
   *       400: { description: Bad session or paths. }
   *       403: { description: The session belongs to someone else. }
   */
  app.post("/deleteItems", async (req, res) => {
    const session = ownedSession(req, res);
    if (!session) return;
    const plan = readDeletePlan(req.body);
    if (typeof plan === "string") return res.status(400).json({ error: plan });
    const key = opKey(session, req);
    ctx.log.info(
      `Deleting ${plan.paths.length} item(s): ${req.body?.sessionId} (permanent=${plan.permanent})`,
    );
    try {
      await ensureSessionAlive(session);
    } catch (error) {
      if (answerIfSessionLost(session, error, res)) return;
    }
    try {
      res.json(
        await deleteItems(
          ctx,
          session,
          plan,
          () => key !== null && cancelledOps.get(key) === true,
        ),
      );
    } catch (error) {
      if (answerIfSessionLost(session, error, res)) return;
      if (plan.permanent) {
        ctx.log.warn(`Permanent delete failed: ${(error as Error).message}`);
        res.status(409).json({ error: "Permanent delete failed" });
      } else
        res
          .status(409)
          .json({ error: (error as Error).message, trashUnavailable: true });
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
    const session = ownedSession(req, res);
    if (!session) return;
    const key = opKey(session, req);
    if (!key) return res.status(400).json({ error: "opId is required" });
    cancelledOps.set(key, true);
    res.json({ ok: true });
  });
}

import type { Express } from "express";
import { getErrorMessage } from "../../utils/error-message.js";
import { createLogger } from "../shared/logger.js";
import { execChannel, getSessionSftp } from "./session.js";
import {
  startHostTransfer,
  getTransferStatus,
  listActiveTransfers,
  cleanupCancelledTransfer,
  retryHostTransfer,
  previewArchiveTransferMethod,
} from "./transfer-engine.js";
import { probeHungStreamTransfers } from "./transfer-hung.js";
import { requestTransferCancel } from "./transfer-cancel.js";
import { type HostTransferDeps } from "./transfer-state.js";
import type { FeatureContext } from "../types.js";

import type { SessionStore } from "./session-store.js";
import { createTransferConnections } from "./transfer-connections.js";

export function registerHostTransferRoutes(
  app: Express,
  ctx: FeatureContext,
  store: SessionStore,
): void {
  const { sshSessions, scheduleSessionCleanup, verifySessionOwnership } = store;
  const { openDedicatedTransferSession, closeDedicatedTransferSession } =
    createTransferConnections(ctx, store);
  const fileLogger = createLogger(ctx.log);
  const hostTransferDeps: HostTransferDeps = {
    sshSessions,
    getSessionSftp,
    execChannel,
    verifySessionOwnership,
    openDedicatedTransferSession,
    closeDedicatedTransferSession,
  };

  /**
   * @openapi
   * /plugin-api/file-manager/transferMethodPreview:
   *   post:
   *     summary: Preview how a host to host transfer would run
   *     description: Says whether tar or per-file SFTP would be used, and why, without moving anything.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sourceSessionId, destSessionId, sourcePaths, destPath]
   *             properties:
   *               sourceSessionId: { type: string }
   *               destSessionId: { type: string }
   *               sourcePaths: { type: array, items: { type: string } }
   *               destPath: { type: string }
   *               methodPreference: { type: string, enum: [auto, tar, item_sftp] }
   *     responses:
   *       200: { description: The chosen method and the reason. }
   *       400: { description: Missing parameters. }
   */
  app.post("/transferMethodPreview", async (req, res) => {
    const {
      sourceSessionId,
      destSessionId,
      sourcePaths,
      destPath,
      methodPreference,
    } = req.body;
    if (
      !sourceSessionId ||
      !destSessionId ||
      !destPath ||
      !sourcePaths ||
      !Array.isArray(sourcePaths) ||
      sourcePaths.length === 0
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }
    try {
      const userId = ctx.currentActor();
      const preview = await previewArchiveTransferMethod(hostTransferDeps, {
        sourceSessionId,
        destSessionId,
        sourcePaths,
        destPath,
        methodPreference:
          methodPreference === "tar" || methodPreference === "item_sftp"
            ? methodPreference
            : "auto",
        userId: userId ?? "",
      });
      res.json(preview);
    } catch (err) {
      fileLogger.error("Failed to preview transfer method", err, {
        operation: "host_transfer",
        sourceSessionId,
        destSessionId,
        sourcePaths,
      });
      res.status(500).json({ error: "Failed to preview method" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transferToHost:
   *   post:
   *     summary: Copy or move files from one host to another
   *     description: Starts a background transfer between two of the caller's file manager sessions.
   *     tags: [File Manager]
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sourceSessionId, destSessionId, sourcePaths, destPath]
   *             properties:
   *               sourceSessionId: { type: string }
   *               destSessionId: { type: string }
   *               sourcePaths: { type: array, items: { type: string } }
   *               destPath: { type: string }
   *               methodPreference: { type: string, enum: [auto, tar, item_sftp] }
   *               move: { type: boolean, description: Delete the source after a successful copy. }
   *               parallelSegmentCount: { type: integer }
   *     responses:
   *       200: { description: The new transfer id. }
   *       400: { description: Missing parameters or a session is not connected. }
   *       403: { description: A session belongs to someone else. }
   *       500: { description: The transfer could not start. }
   */
  app.post("/transferToHost", async (req, res) => {
    const {
      sourceSessionId,
      sourcePaths,
      destSessionId,
      destPath,
      move,
      methodPreference,
      parallelSegmentCount: parallelSegmentCountRaw,
    } = req.body;
    const userId = ctx.currentActor();

    if (
      !sourceSessionId ||
      !destSessionId ||
      !destPath ||
      !sourcePaths ||
      !Array.isArray(sourcePaths) ||
      sourcePaths.length === 0
    ) {
      return res.status(400).json({ error: "Missing required parameters" });
    }

    const sourceSession = sshSessions[sourceSessionId];
    const destSession = sshSessions[destSessionId];
    if (!sourceSession?.isConnected || !destSession?.isConnected) {
      return res.status(400).json({ error: "SSH session not connected" });
    }
    if (
      !userId ||
      !verifySessionOwnership(sourceSession, userId) ||
      !verifySessionOwnership(destSession, userId)
    ) {
      return res.status(403).json({ error: "Session access denied" });
    }

    sourceSession.lastActive = Date.now();
    destSession.lastActive = Date.now();
    scheduleSessionCleanup(sourceSessionId);
    scheduleSessionCleanup(destSessionId);

    try {
      const rawParallel = Number(parallelSegmentCountRaw);
      const parallelSegmentCount = Number.isFinite(rawParallel)
        ? Math.max(1, Math.min(8, Math.floor(rawParallel)))
        : undefined;

      const { transferId } = startHostTransfer(hostTransferDeps, {
        sourceSessionId,
        sourcePaths,
        destSessionId,
        destPath,
        move: !!move,
        userId,
        methodPreference:
          methodPreference === "tar" || methodPreference === "item_sftp"
            ? methodPreference
            : "auto",
        parallelSegmentCount,
      });

      res.json({ transferId });
    } catch (err) {
      fileLogger.error("Failed to start host transfer", err, {
        operation: "host_transfer",
        sourceSessionId,
        destSessionId,
        sourcePaths,
      });
      res.status(500).json({ error: "Failed to start transfer" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/activeTransfers:
   *   get:
   *     summary: List the caller's running host to host transfers
   *     tags: [File Manager]
   *     responses:
   *       200: { description: The active transfers. }
   *       401: { description: Not signed in. }
   */
  app.get("/activeTransfers", async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    await probeHungStreamTransfers(hostTransferDeps);
    res.json({ transfers: listActiveTransfers(userId) });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transferStatus/{transferId}:
   *   get:
   *     summary: Get a transfer's progress
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: transferId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: The transfer's status and progress. }
   *       401: { description: Not signed in. }
   *       404: { description: No such transfer for this user. }
   */
  app.get("/transferStatus/:transferId", async (req, res) => {
    const userId = ctx.currentActor();
    const transferId = req.params.transferId;
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    await probeHungStreamTransfers(hostTransferDeps);
    const status = getTransferStatus(transferId, userId);
    if (!status) return res.status(404).json({ error: "Transfer not found" });
    res.json(status);
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transferCancel/{transferId}:
   *   post:
   *     summary: Cancel a running transfer
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: transferId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: The transfer was asked to stop. }
   *       401: { description: Not signed in. }
   */
  app.post("/transferCancel/:transferId", (req, res) => {
    const userId = ctx.currentActor();
    const transferId = req.params.transferId;
    const cancelled = userId
      ? requestTransferCancel(transferId, userId)
      : false;
    if (!cancelled)
      return res
        .status(404)
        .json({ error: "Transfer not found or not running" });
    res.json({ ok: true });
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transferCleanup/{transferId}:
   *   post:
   *     summary: Remove the partial files a cancelled transfer left
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: transferId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: What was removed. }
   *       401: { description: Not signed in. }
   *       404: { description: No such transfer for this user. }
   */
  app.post("/transferCleanup/:transferId", async (req, res) => {
    const userId = ctx.currentActor();
    const transferId = req.params.transferId;
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    try {
      const result = await cleanupCancelledTransfer(
        hostTransferDeps,
        transferId,
        userId,
      );
      res.json(result);
    } catch (err) {
      const message = getErrorMessage(err, "Failed to clean up transfer");
      const status = message === "Transfer not found" ? 404 : 400;
      res.status(status).json({ error: message });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transferRetry/{transferId}:
   *   post:
   *     summary: Retry a failed or cancelled transfer
   *     tags: [File Manager]
   *     parameters:
   *       - in: path
   *         name: transferId
   *         required: true
   *         schema: { type: string }
   *     responses:
   *       200: { description: The transfer started again. }
   *       401: { description: Not signed in. }
   *       404: { description: No such transfer for this user. }
   */
  app.post("/transferRetry/:transferId", (req, res) => {
    const userId = ctx.currentActor();
    const transferId = req.params.transferId;
    if (!userId)
      return res.status(401).json({ error: "Authentication required" });
    const retried = retryHostTransfer(hostTransferDeps, transferId, userId);
    if (!retried)
      return res
        .status(404)
        .json({ error: "Transfer not found or not retryable" });
    res.json({ ok: true, transferId });
  });
}

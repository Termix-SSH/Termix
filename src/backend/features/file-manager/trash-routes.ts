import type { Express, Request, Response } from "express";
import { sendRemoteFailure } from "./error-message.js";
import { openSession, type SessionDeps } from "./open-session.js";
import { getSessionSftp } from "./session.js";
import { retentionDays, TRASH_RETENTION_DAYS_KEY } from "./trash-retention.js";
import {
  emptyTrash,
  listTrash,
  permanentlyDeleteTrashItem,
  restoreTrashItem,
} from "./trash-service.js";

export function registerTrashRoutes(app: Express, deps: SessionDeps): void {
  const { ctx } = deps;
  // Trash retention is an install-wide admin setting, not a per-host check.
  const canManageRetention = () => ctx.rbac.has("admin.settings.manage");
  const ownedSession = (req: Request, res: Response) =>
    openSession(deps, req.body?.sessionId ?? req.query?.sessionId, res);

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
    const session = ownedSession(req, res);
    if (!session) return;
    try {
      const days = await retentionDays(ctx);
      res.json({
        items: await listTrash(await getSessionSftp(session), days),
        retentionDays: days,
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
    const session = ownedSession(req, res);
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
    const session = ownedSession(req, res);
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
    const session = ownedSession(req, res);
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
    const days = Number(req.body?.retentionDays);
    if (!Number.isInteger(days) || days < 1 || days > 3650) {
      return res
        .status(400)
        .json({ error: "Retention must be between 1 and 3650 days" });
    }
    await ctx.settings.set(TRASH_RETENTION_DAYS_KEY, String(days));
    return res.json({ retentionDays: days });
  });
}

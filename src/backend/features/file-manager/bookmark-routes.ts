import type { Express, Request, Response } from "express";
import { and, desc, eq } from "drizzle-orm";
import type { FeatureContext, FeatureTable } from "../types.js";
import type {
  PinnedRow,
  RecentRow,
  ShortcutRow,
  TransferRecentRow,
} from "./tables.js";

export interface BookmarkTables {
  recent: FeatureTable<RecentRow>;
  pinned: FeatureTable<PinnedRow>;
  shortcuts: FeatureTable<ShortcutRow>;
  transferRecent: FeatureTable<TransferRecentRow>;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Recent/pinned/shortcut files and recent transfer destinations, adopted from
 * core's host.ts and host-file-manager-bookmark-routes.ts. Kept simple, direct
 * Drizzle calls rather than a repository layer, since each is a handful of
 * lines and nothing else in the plugin reuses them.
 */
export function registerBookmarkRoutes(
  app: Express,
  ctx: FeatureContext,
  tables: BookmarkTables,
): void {
  const { recent, pinned, shortcuts, transferRecent } = tables;

  /**
   * @openapi
   * /plugin-api/file-manager/recent:
   *   get:
   *     summary: Get recent files
   *     description: Retrieves a list of recent files for a specific host.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of recent files.
   *       400:
   *         description: Invalid userId or hostId.
   *       500:
   *         description: Failed to fetch recent files.
   */
  app.get("/recent", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const hostIdQuery = Array.isArray(req.query.hostId)
      ? req.query.hostId[0]
      : req.query.hostId;
    const hostId = hostIdQuery ? parseInt(hostIdQuery as string) : null;

    if (!isNonEmptyString(userId)) {
      return res.status(400).json({ error: "Invalid userId" });
    }
    if (!hostId) {
      return res.status(400).json({ error: "Host ID is required" });
    }

    try {
      const drizzle = ctx.db.client();
      const rows = await drizzle
        .select()
        .from(recent)
        .where(and(eq(recent.userId, userId), eq(recent.hostId, hostId)))
        .orderBy(desc(recent.lastOpened))
        .limit(20);
      res.json(rows);
    } catch (err) {
      ctx.log.error("Failed to fetch recent files", err as Error);
      res.status(500).json({ error: "Failed to fetch recent files" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/recent:
   *   post:
   *     summary: Add recent file
   *     description: Adds a file to the list of recent files for a host.
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Recent file added.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to add recent file.
   */
  app.post("/recent", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path, name } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      const existing = await drizzle
        .select()
        .from(recent)
        .where(
          and(
            eq(recent.userId, userId),
            eq(recent.hostId, hostId),
            eq(recent.path, path),
          ),
        )
        .limit(1);

      const now = new Date().toISOString();
      if (existing[0]) {
        await drizzle
          .update(recent)
          .set({ name: name ?? existing[0].name, lastOpened: now })
          .where(eq(recent.id, existing[0].id));
      } else {
        await drizzle.insert(recent).values({
          userId,
          hostId,
          path,
          name: name ?? path,
          lastOpened: now,
        });
      }
      await ctx.db.persist();
      res.json({ message: "Recent file added" });
    } catch (err) {
      ctx.log.error("Failed to add recent file", err as Error);
      res.status(500).json({ error: "Failed to add recent file" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/recent:
   *   delete:
   *     summary: Remove recent file
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Recent file removed.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to remove recent file.
   */
  app.delete("/recent", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      await drizzle
        .delete(recent)
        .where(
          and(
            eq(recent.userId, userId),
            eq(recent.hostId, hostId),
            eq(recent.path, path),
          ),
        );
      await ctx.db.persist();
      res.json({ message: "Recent file removed" });
    } catch (err) {
      ctx.log.error("Failed to remove recent file", err as Error);
      res.status(500).json({ error: "Failed to remove recent file" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/pinned:
   *   get:
   *     summary: Get pinned files
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of pinned files.
   *       400:
   *         description: Invalid userId or hostId.
   *       500:
   *         description: Failed to fetch pinned files.
   */
  app.get("/pinned", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const hostIdQuery = Array.isArray(req.query.hostId)
      ? req.query.hostId[0]
      : req.query.hostId;
    const hostId = hostIdQuery ? parseInt(hostIdQuery as string) : null;

    if (!isNonEmptyString(userId)) {
      return res.status(400).json({ error: "Invalid userId" });
    }
    if (!hostId) {
      return res.status(400).json({ error: "Host ID is required" });
    }

    try {
      const drizzle = ctx.db.client();
      const rows = await drizzle
        .select()
        .from(pinned)
        .where(and(eq(pinned.userId, userId), eq(pinned.hostId, hostId)))
        .orderBy(desc(pinned.pinnedAt));
      res.json(rows);
    } catch (err) {
      ctx.log.error("Failed to fetch pinned files", err as Error);
      res.status(500).json({ error: "Failed to fetch pinned files" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/pinned:
   *   post:
   *     summary: Add pinned file
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: File pinned.
   *       400:
   *         description: Invalid data.
   *       409:
   *         description: File already pinned.
   *       500:
   *         description: Failed to pin file.
   */
  app.post("/pinned", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path, name } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      const existing = await drizzle
        .select()
        .from(pinned)
        .where(
          and(
            eq(pinned.userId, userId),
            eq(pinned.hostId, hostId),
            eq(pinned.path, path),
          ),
        )
        .limit(1);

      if (existing[0]) {
        return res.status(409).json({ error: "File already pinned" });
      }

      await drizzle.insert(pinned).values({
        userId,
        hostId,
        path,
        name: name ?? path,
        pinnedAt: new Date().toISOString(),
      });
      await ctx.db.persist();
      res.json({ message: "File pinned" });
    } catch (err) {
      ctx.log.error("Failed to pin file", err as Error);
      res.status(500).json({ error: "Failed to pin file" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/pinned:
   *   delete:
   *     summary: Remove pinned file
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Pinned file removed.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to remove pinned file.
   */
  app.delete("/pinned", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      await drizzle
        .delete(pinned)
        .where(
          and(
            eq(pinned.userId, userId),
            eq(pinned.hostId, hostId),
            eq(pinned.path, path),
          ),
        );
      await ctx.db.persist();
      res.json({ message: "Pinned file removed" });
    } catch (err) {
      ctx.log.error("Failed to remove pinned file", err as Error);
      res.status(500).json({ error: "Failed to remove pinned file" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/shortcuts:
   *   get:
   *     summary: Get shortcuts
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: hostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of shortcuts.
   *       400:
   *         description: Invalid userId or hostId.
   *       500:
   *         description: Failed to fetch shortcuts.
   */
  app.get("/shortcuts", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const hostIdQuery = Array.isArray(req.query.hostId)
      ? req.query.hostId[0]
      : req.query.hostId;
    const hostId = hostIdQuery ? parseInt(hostIdQuery as string) : null;

    if (!isNonEmptyString(userId)) {
      return res.status(400).json({ error: "Invalid userId" });
    }
    if (!hostId) {
      return res.status(400).json({ error: "Host ID is required" });
    }

    try {
      const drizzle = ctx.db.client();
      const rows = await drizzle
        .select()
        .from(shortcuts)
        .where(and(eq(shortcuts.userId, userId), eq(shortcuts.hostId, hostId)))
        .orderBy(desc(shortcuts.createdAt));
      res.json(rows);
    } catch (err) {
      ctx.log.error("Failed to fetch shortcuts", err as Error);
      res.status(500).json({ error: "Failed to fetch shortcuts" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/shortcuts:
   *   post:
   *     summary: Add shortcut
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Shortcut added.
   *       400:
   *         description: Invalid data.
   *       409:
   *         description: Shortcut already exists.
   *       500:
   *         description: Failed to add shortcut.
   */
  app.post("/shortcuts", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path, name } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      const existing = await drizzle
        .select()
        .from(shortcuts)
        .where(
          and(
            eq(shortcuts.userId, userId),
            eq(shortcuts.hostId, hostId),
            eq(shortcuts.path, path),
          ),
        )
        .limit(1);

      if (existing[0]) {
        return res.status(409).json({ error: "Shortcut already exists" });
      }

      await drizzle.insert(shortcuts).values({
        userId,
        hostId,
        path,
        name: name ?? path,
        createdAt: new Date().toISOString(),
      });
      await ctx.db.persist();
      res.json({ message: "Shortcut added" });
    } catch (err) {
      ctx.log.error("Failed to add shortcut", err as Error);
      res.status(500).json({ error: "Failed to add shortcut" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/shortcuts:
   *   delete:
   *     summary: Remove shortcut
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Shortcut removed.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to remove shortcut.
   */
  app.delete("/shortcuts", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { hostId, path } = req.body;

    if (!isNonEmptyString(userId) || !hostId || !path) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      await drizzle
        .delete(shortcuts)
        .where(
          and(
            eq(shortcuts.userId, userId),
            eq(shortcuts.hostId, hostId),
            eq(shortcuts.path, path),
          ),
        );
      await ctx.db.persist();
      res.json({ message: "Shortcut removed" });
    } catch (err) {
      ctx.log.error("Failed to remove shortcut", err as Error);
      res.status(500).json({ error: "Failed to remove shortcut" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transfer-recent:
   *   get:
   *     summary: Get recent transfer destinations
   *     description: Retrieves recently used host-to-host transfer destinations for a source host.
   *     tags:
   *       - File Manager
   *     parameters:
   *       - in: query
   *         name: sourceHostId
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: A list of recent transfer destinations.
   *       400:
   *         description: Invalid userId or sourceHostId.
   *       500:
   *         description: Failed to fetch recent destinations.
   */
  app.get("/transfer-recent", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const sourceHostIdQuery = Array.isArray(req.query.sourceHostId)
      ? req.query.sourceHostId[0]
      : req.query.sourceHostId;
    const sourceHostId = sourceHostIdQuery
      ? parseInt(sourceHostIdQuery as string)
      : null;

    if (!isNonEmptyString(userId)) {
      return res.status(400).json({ error: "Invalid userId" });
    }
    if (!sourceHostId) {
      return res.status(400).json({ error: "Source host ID is required" });
    }

    try {
      const drizzle = ctx.db.client();
      const rows = await drizzle
        .select()
        .from(transferRecent)
        .where(
          and(
            eq(transferRecent.userId, userId),
            eq(transferRecent.sourceHostId, sourceHostId),
          ),
        )
        .orderBy(desc(transferRecent.lastUsed))
        .limit(10);
      res.json(rows);
    } catch (err) {
      ctx.log.error(
        "Failed to fetch transfer recent destinations",
        err as Error,
      );
      res.status(500).json({ error: "Failed to fetch recent destinations" });
    }
  });

  /**
   * @openapi
   * /plugin-api/file-manager/transfer-recent:
   *   post:
   *     summary: Save a recent transfer destination
   *     tags:
   *       - File Manager
   *     responses:
   *       200:
   *         description: Recent destination saved.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to save recent destination.
   */
  app.post("/transfer-recent", async (req: Request, res: Response) => {
    const userId = ctx.currentActor();
    const { sourceHostId, destHostId, destPath, destPathLabel } = req.body;

    if (
      !isNonEmptyString(userId) ||
      !sourceHostId ||
      !destHostId ||
      !destPath
    ) {
      return res.status(400).json({ error: "Invalid data" });
    }

    try {
      const drizzle = ctx.db.client();
      const existing = await drizzle
        .select()
        .from(transferRecent)
        .where(
          and(
            eq(transferRecent.userId, userId),
            eq(transferRecent.sourceHostId, sourceHostId),
            eq(transferRecent.destHostId, destHostId),
            eq(transferRecent.destPath, destPath),
          ),
        )
        .limit(1);

      const now = new Date().toISOString();
      if (existing[0]) {
        await drizzle
          .update(transferRecent)
          .set({
            destPathLabel: destPathLabel ?? existing[0].destPathLabel,
            lastUsed: now,
          })
          .where(eq(transferRecent.id, existing[0].id));
      } else {
        await drizzle.insert(transferRecent).values({
          userId,
          sourceHostId,
          destHostId,
          destPath,
          destPathLabel: destPathLabel ?? destPath,
          lastUsed: now,
        });
      }

      // Keep only the 10 most recent destinations per source host.
      const all = await drizzle
        .select()
        .from(transferRecent)
        .where(
          and(
            eq(transferRecent.userId, userId),
            eq(transferRecent.sourceHostId, sourceHostId),
          ),
        )
        .orderBy(desc(transferRecent.lastUsed));
      const stale = all.slice(10);
      for (const row of stale) {
        await drizzle
          .delete(transferRecent)
          .where(eq(transferRecent.id, row.id));
      }

      await ctx.db.persist();
      res.json({ message: "Recent destination saved" });
    } catch (err) {
      ctx.log.error("Failed to save transfer recent destination", err as Error);
      res.status(500).json({ error: "Failed to save recent destination" });
    }
  });
}

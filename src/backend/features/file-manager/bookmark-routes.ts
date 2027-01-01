import type { Express, Request, Response } from "express";
import { and, desc, eq, inArray } from "drizzle-orm";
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

/** What the three lists of paths on a host share. */
type PathRow = Omit<RecentRow, "lastOpened">;

const RECENT_SHOWN = 20;
const TRANSFER_TARGETS_KEPT = 10;

/** The id in a query, or null. */
function queryId(value: unknown): number | null {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return (typeof first === "string" && parseInt(first)) || null;
}

/** Recent, pinned and shortcut files, and recent transfer destinations. */
export function registerBookmarkRoutes(
  app: Express,
  ctx: FeatureContext,
  tables: BookmarkTables,
): void {
  const { recent, pinned, shortcuts, transferRecent } = tables;

  /** Runs a handler for the signed in user; a failure is logged and a 500. */
  const handle =
    (
      failed: string,
      run: (userId: string, req: Request, res: Response) => Promise<unknown>,
    ) =>
    async (req: Request, res: Response) => {
      const userId = ctx.currentActor();
      if (!userId) return res.status(400).json({ error: "Invalid userId" });
      try {
        await run(userId, req, res);
      } catch (error) {
        ctx.log.error(failed, error as Error);
        res.status(500).json({ error: failed });
      }
    };

  /** The three handlers of one list, newest first by its `time` column. */
  function pathList<Row extends PathRow>(
    listTable: FeatureTable<Row>,
    time: Exclude<keyof Row & string, keyof PathRow>,
    texts: Record<"fetch" | "add" | "added" | "remove" | "removed", string>,
  ) {
    const table = listTable as unknown as FeatureTable<PathRow>;
    const newest = desc(listTable[time]);
    const db = () => ctx.db.client();
    const onHost = (userId: string, hostId: number) =>
      and(eq(table.userId, userId), eq(table.hostId, hostId));

    /** Adds a path; `again` answers for one that is there already. */
    const add = (
      again: (row: PathRow, name: unknown, res: Response) => Promise<unknown>,
    ) =>
      handle(texts.add, async (userId, req, res) => {
        const { hostId, path, name } = req.body;
        if (!hostId || !path)
          return res.status(400).json({ error: "Invalid data" });
        const [existing] = await db()
          .select()
          .from(table)
          .where(and(onHost(userId, hostId), eq(table.path, path)))
          .limit(1);
        if (existing) return again(existing as PathRow, name, res);
        await db()
          .insert(table)
          .values({
            userId,
            hostId,
            path,
            name: name ?? path,
            [time]: new Date().toISOString(),
          });
        res.json({ message: texts.added });
      });

    return {
      add,
      list: (limit = -1) =>
        handle(texts.fetch, async (userId, req, res) => {
          const hostId = queryId(req.query.hostId);
          if (!hostId)
            return res.status(400).json({ error: "Host ID is required" });
          const rows = db()
            .select()
            .from(table)
            .where(onHost(userId, hostId))
            .orderBy(newest);
          res.json(await (limit > 0 ? rows.limit(limit) : rows));
        }),
      remove: handle(texts.remove, async (userId, req, res) => {
        const { hostId, path } = req.body;
        if (!hostId || !path)
          return res.status(400).json({ error: "Invalid data" });
        await db()
          .delete(table)
          .where(and(onHost(userId, hostId), eq(table.path, path)));
        res.json({ message: texts.removed });
      }),
    };
  }

  const recentList = pathList(recent, "lastOpened", {
    fetch: "Failed to fetch recent files",
    add: "Failed to add recent file",
    added: "Recent file added",
    remove: "Failed to remove recent file",
    removed: "Recent file removed",
  });
  const pinnedList = pathList(pinned, "pinnedAt", {
    fetch: "Failed to fetch pinned files",
    add: "Failed to pin file",
    added: "File pinned",
    remove: "Failed to remove pinned file",
    removed: "Pinned file removed",
  });
  const shortcutList = pathList(shortcuts, "createdAt", {
    fetch: "Failed to fetch shortcuts",
    add: "Failed to add shortcut",
    added: "Shortcut added",
    remove: "Failed to remove shortcut",
    removed: "Shortcut removed",
  });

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
  app.get("/recent", recentList.list(RECENT_SHOWN));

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
  app.post(
    "/recent",
    recentList.add(async (row, name, res) => {
      await ctx.db
        .client()
        .update(recent)
        .set({
          name: (name as string) ?? row.name,
          lastOpened: new Date().toISOString(),
        })
        .where(eq(recent.id, row.id));
      res.json({ message: "Recent file added" });
    }),
  );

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
  app.delete("/recent", recentList.remove);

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
  app.get("/pinned", pinnedList.list());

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
  app.post(
    "/pinned",
    pinnedList.add(async (_row, _name, res) =>
      res.status(409).json({ error: "File already pinned" }),
    ),
  );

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
  app.delete("/pinned", pinnedList.remove);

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
  app.get("/shortcuts", shortcutList.list());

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
  app.post(
    "/shortcuts",
    shortcutList.add(async (_row, _name, res) =>
      res.status(409).json({ error: "Shortcut already exists" }),
    ),
  );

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
  app.delete("/shortcuts", shortcutList.remove);

  const targetsOf = (userId: string, sourceHostId: number) =>
    ctx.db
      .client()
      .select()
      .from(transferRecent)
      .where(
        and(
          eq(transferRecent.userId, userId),
          eq(transferRecent.sourceHostId, sourceHostId),
        ),
      )
      .orderBy(desc(transferRecent.lastUsed));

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
  app.get(
    "/transfer-recent",
    handle("Failed to fetch recent destinations", async (userId, req, res) => {
      const sourceHostId = queryId(req.query.sourceHostId);
      if (!sourceHostId)
        return res.status(400).json({ error: "Source host ID is required" });
      res.json(
        await targetsOf(userId, sourceHostId).limit(TRANSFER_TARGETS_KEPT),
      );
    }),
  );

  /**
   * @openapi
   * /plugin-api/file-manager/transfer-recent:
   *   post:
   *     summary: Save a recent transfer destination
   *     tags:
   *       - File Manager
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [sourceHostId, destHostId, destPath]
   *             properties:
   *               sourceHostId:
   *                 type: integer
   *               destHostId:
   *                 type: integer
   *               destPath:
   *                 type: string
   *               destPathLabel:
   *                 type: string
   *     responses:
   *       200:
   *         description: Recent destination saved.
   *       400:
   *         description: Invalid data.
   *       500:
   *         description: Failed to save recent destination.
   */
  app.post(
    "/transfer-recent",
    handle("Failed to save recent destination", async (userId, req, res) => {
      const { sourceHostId, destHostId, destPath, destPathLabel } = req.body;
      if (!sourceHostId || !destHostId || !destPath)
        return res.status(400).json({ error: "Invalid data" });

      const db = ctx.db.client();
      const lastUsed = new Date().toISOString();
      const targets = await targetsOf(userId, sourceHostId);
      const known = targets.find(
        (row) =>
          row.destHostId === Number(destHostId) && row.destPath === destPath,
      );
      if (known) {
        await db
          .update(transferRecent)
          .set({
            destPathLabel: destPathLabel ?? known.destPathLabel,
            lastUsed,
          })
          .where(eq(transferRecent.id, known.id));
      } else {
        await db.insert(transferRecent).values({
          userId,
          sourceHostId,
          destHostId,
          destPath,
          destPathLabel: destPathLabel ?? destPath,
          lastUsed,
        });
        const old = targets.slice(TRANSFER_TARGETS_KEPT - 1);
        if (old.length)
          await db.delete(transferRecent).where(
            inArray(
              transferRecent.id,
              old.map((row) => row.id),
            ),
          );
      }
      res.json({ message: "Recent destination saved" });
    }),
  );
}

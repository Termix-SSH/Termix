import { type RequestHandler, type Router } from "express";
import { looksLikeSecret } from "../../../types/command-secrets.js";
import type { HistoryFilter } from "./history-repository.js";
import type { TerminalRouteDeps } from "./route-deps.js";
import { USER_KEYS } from "./settings.js";

const PAGE = 50;
const MAX_PAGE = 200;
const MAX_TEXT = 500;

const BAD_FILTER = { error: "Invalid filter" };

/** The filter of a request, or null when a part of it can't be read. */
function readFilter(source: Record<string, unknown>): HistoryFilter | null {
  const filter: HistoryFilter = {};
  const { text, hostId, since, until } = source;
  if (text !== undefined && text !== "") {
    if (typeof text !== "string" || text.length > MAX_TEXT) return null;
    filter.text = text;
  }
  if (hostId !== undefined && hostId !== "") {
    const id = Number(hostId);
    if (!Number.isInteger(id) || id <= 0) return null;
    filter.hostId = id;
  }
  for (const [key, value] of Object.entries({ since, until })) {
    if (value === undefined || value === "") continue;
    const time = typeof value === "string" ? Date.parse(value) : NaN;
    if (Number.isNaN(time)) return null;
    filter[key as "since" | "until"] = new Date(time).toISOString();
  }
  return filter;
}

/**
 * The caller's own history on every host: search it, delete what a search
 * finds, and clean out secrets saved before the rules were this strict.
 */
export function registerHistorySearchRoutes(
  router: Router,
  { ctx, log, history }: TerminalRouteDeps,
  json: RequestHandler,
): void {
  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history:
   *   get:
   *     summary: Search command history
   *     description: The caller's own commands on every host, newest first. A command run many times on a host is listed once per page. The first page also has the number of saved entries that match.
   *     tags:
   *       - Terminal
   *     parameters:
   *       - in: query
   *         name: text
   *         schema:
   *           type: string
   *         description: Text in the command, in any case.
   *       - in: query
   *         name: hostId
   *         schema:
   *           type: integer
   *       - in: query
   *         name: since
   *         schema:
   *           type: string
   *           format: date-time
   *       - in: query
   *         name: until
   *         schema:
   *           type: string
   *           format: date-time
   *       - in: query
   *         name: before
   *         schema:
   *           type: integer
   *         description: The next value of the page before this one.
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *           default: 50
   *           maximum: 200
   *     responses:
   *       200:
   *         description: entries (id, hostId, command, executedAt), next (null on the last page) and, on the first page, total.
   *       400:
   *         description: Invalid filter.
   *       500:
   *         description: Failed to search history.
   */
  router.get("/command-history", async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(400).json({ error: "Invalid request" });
    const filter = readFilter(req.query);
    const before = req.query.before ? Number(req.query.before) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : PAGE;
    if (
      !filter ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      (before !== undefined && !Number.isInteger(before))
    ) {
      return res.status(400).json(BAD_FILTER);
    }
    try {
      const page = await history.search(
        userId,
        filter,
        before,
        Math.min(limit, MAX_PAGE),
      );
      if (before !== undefined) return res.json(page);
      const total = await history.count(userId, filter);
      res.json({ ...page, total });
    } catch (err) {
      log.error("Failed to search command history", err);
      res.status(500).json({ error: "Failed to search history" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/delete-matching:
   *   post:
   *     summary: Delete the history a search finds
   *     description: Deletes every one of the caller's own entries that matches. Without a filter, the whole history on every host.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               text:
   *                 type: string
   *               hostId:
   *                 type: integer
   *               since:
   *                 type: string
   *                 format: date-time
   *               until:
   *                 type: string
   *                 format: date-time
   *     responses:
   *       200:
   *         description: How many entries were deleted.
   *       400:
   *         description: Invalid filter.
   *       500:
   *         description: Failed to delete history.
   */
  router.post("/command-history/delete-matching", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(400).json({ error: "Invalid request" });
    const filter = readFilter(req.body ?? {});
    if (!filter) return res.status(400).json(BAD_FILTER);
    try {
      const deleted = await history.count(userId, filter);
      if (deleted > 0) await history.deleteMatching(userId, filter);
      log.info("Terminal history deleted by filter", {
        operation: "terminal_history_delete_matching",
        userId,
        deleted,
      });
      res.json({ deleted });
    } catch (err) {
      log.error("Failed to delete command history", err);
      res.status(500).json({ error: "Failed to delete history" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/secrets:
   *   get:
   *     summary: Count old history entries that look like secrets
   *     description: Checks the caller's own history once with the rules new commands go through. After the caller cleaned or kept them, count is 0.
   *     tags:
   *       - Terminal
   *     responses:
   *       200:
   *         description: count, never the commands.
   *       500:
   *         description: Failed to check history.
   */
  router.get("/command-history/secrets", async (_req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(400).json({ error: "Invalid request" });
    try {
      if (
        (await ctx.settings.getUser(userId, USER_KEYS.historyChecked)) === true
      ) {
        return res.json({ count: 0 });
      }
      const count = (await history.findIds(userId, looksLikeSecret)).length;
      // Nothing new gets in that would have to be found later.
      if (count === 0) {
        await ctx.settings.setUser(userId, USER_KEYS.historyChecked, true);
      }
      res.json({ count });
    } catch (err) {
      log.error("Failed to check command history", err);
      res.status(500).json({ error: "Failed to check history" });
    }
  });

  /**
   * @openapi
   * /plugin-api/ssh-terminal/command-history/secrets:
   *   post:
   *     summary: Clean old history entries that look like secrets
   *     description: Deletes them, or keeps them. Either way they are not counted again.
   *     tags:
   *       - Terminal
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [action]
   *             properties:
   *               action:
   *                 type: string
   *                 enum: [delete, keep]
   *     responses:
   *       200:
   *         description: How many entries were deleted.
   *       400:
   *         description: Invalid action.
   *       500:
   *         description: Failed to clean history.
   */
  router.post("/command-history/secrets", json, async (req, res) => {
    const userId = ctx.currentActor();
    if (!userId) return res.status(400).json({ error: "Invalid request" });
    const action = req.body?.action;
    if (action !== "delete" && action !== "keep") {
      return res.status(400).json({ error: "Invalid action" });
    }
    try {
      let deleted = 0;
      if (action === "delete") {
        const ids = await history.findIds(userId, looksLikeSecret);
        if (ids.length > 0) await history.deleteIds(userId, ids);
        deleted = ids.length;
        log.info("Secrets removed from terminal history", {
          operation: "terminal_history_clean",
          userId,
          deleted,
        });
      }
      await ctx.settings.setUser(userId, USER_KEYS.historyChecked, true);
      res.json({ deleted });
    } catch (err) {
      log.error("Failed to clean command history", err);
      res.status(500).json({ error: "Failed to clean history" });
    }
  });
}

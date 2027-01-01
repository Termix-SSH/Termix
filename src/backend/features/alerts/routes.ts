import type { Request, Response, Router } from "express";
import {
  CREATABLE_CHANNEL_TYPES,
  isSeverity,
  type AlertRule,
} from "../../../types/alerts/types.js";
import type { FeatureContext } from "../types.js";
import type { Announcements } from "./announcements.js";
import type { AlertsRepository } from "./repository.js";
import type { SenderDeps } from "./channels/types.js";

import type { AlertStream } from "./stream.js";
import type { Maintenance } from "./maintenance.js";
import type { TimedRepository } from "./timed-repository.js";
import type { ReadLinks } from "./read-link.js";
import { getRequestBaseUrl } from "../../http/request-origin.js";
import { registerMaintenanceRoutes } from "./maintenance-routes.js";
import { registerReadRoutes } from "./read-routes.js";

import { idList, positiveInt } from "./route-values.js";
import { actor } from "../shared/requests.js";
import { registerChannelRoutes } from "./channel-routes.js";
import { registerMailRoutes } from "./mail-routes.js";
import { registerDeviceRoutes } from "./device-routes.js";
import { registerBrowserRoutes } from "./browser-routes.js";
import type { VapidKeys } from "./web-push.js";

interface RouteDeps {
  ctx: FeatureContext;
  repository: AlertsRepository;
  stream: AlertStream;
  senders: SenderDeps;
  vapidKeys: () => Promise<VapidKeys>;
  announcements: Announcements;
  timed: TimedRepository;
  maintenance: Maintenance;
  readLinks: ReadLinks;
}

export function registerRoutes(router: Router, deps: RouteDeps): void {
  const { ctx, repository, stream, senders, announcements } = deps;
  const { timed, maintenance, readLinks } = deps;

  // Before the permission check: a signed link is opened with no login.
  registerReadRoutes(router, { repository, readLinks, stream });

  router.use(ctx.rbac.require("use") as never);

  const publishUnread = async (userId: string) => {
    stream.publish(userId, "unread", {
      count: await repository.unreadCount(userId),
    });
  };

  /**
   * @openapi
   * /plugin-api/alerts/items:
   *   get:
   *     summary: List the caller's alerts
   *     description: Newest first. Brings in any Termix announcement the caller has not seen yet.
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: query
   *         name: unread
   *         schema:
   *           type: boolean
   *       - in: query
   *         name: source
   *         schema:
   *           type: string
   *       - in: query
   *         name: severity
   *         schema:
   *           type: string
   *           enum: [info, success, warning, critical]
   *       - in: query
   *         name: limit
   *         schema:
   *           type: integer
   *       - in: query
   *         name: before
   *         description: Only alerts with a lower id, for paging.
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: The alerts and the unread count.
   *       403:
   *         description: Missing the alerts.use permission.
   */
  router.get("/items", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    await announcements.sync(userId);
    const severity = isSeverity(req.query.severity)
      ? req.query.severity
      : undefined;
    const items = await repository.listItems(userId, {
      unread: req.query.unread === "true",
      source: typeof req.query.source === "string" ? req.query.source : "",
      severity,
      limit: positiveInt(req.query.limit) ?? 50,
      beforeId: positiveInt(req.query.before) ?? undefined,
    });
    res.json({ items, unread: await repository.unreadCount(userId) });
  });

  /**
   * @openapi
   * /plugin-api/alerts/unread:
   *   get:
   *     summary: Count the caller's unread alerts
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The unread count.
   */
  router.get("/unread", async (_req: Request, res: Response) => {
    const userId = actor(ctx);
    await announcements.sync(userId);
    res.json({ count: await repository.unreadCount(userId) });
  });

  /**
   * @openapi
   * /plugin-api/alerts/stream:
   *   get:
   *     summary: Stream new alerts
   *     description: Server-sent events. Sends "unread" with the count on connect and after every change, and "item" with each new or updated alert.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: An event stream.
   */
  router.get("/stream", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    stream.open(req, res, userId, {
      count: await repository.unreadCount(userId),
    });
    // After opening, so what it adds reaches this app as new alerts.
    await announcements.sync(userId);
  });

  /**
   * @openapi
   * /plugin-api/alerts/items/read:
   *   post:
   *     summary: Mark alerts read or unread
   *     tags:
   *       - Alerts
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               ids:
   *                 type: array
   *                 items:
   *                   type: integer
   *               all:
   *                 type: boolean
   *               read:
   *                 type: boolean
   *                 description: False marks them unread. Defaults to true.
   *     responses:
   *       200:
   *         description: The new unread count.
   */
  router.post("/items/read", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const read = body.read !== false;
    const ids = body.all === true ? "all" : idList(body.ids);
    await repository.setRead(userId, ids, read);
    // Their other tabs and devices mark the same rows.
    stream.publish(userId, "read", { ids, read });
    await publishUnread(userId);
    res.json({ count: await repository.unreadCount(userId) });
  });

  /**
   * @openapi
   * /plugin-api/alerts/items/{id}:
   *   delete:
   *     summary: Delete an alert
   *     description: A deleted Termix announcement does not come back.
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Deleted.
   *       404:
   *         description: No such alert for the caller.
   */
  router.delete("/items/:id", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    const item = id ? await repository.deleteItem(userId, id) : null;
    if (!item) return res.status(404).json({ error: "Alert not found" });
    await announcements.forget(userId, item);
    stream.publish(userId, "removed", { ids: [item.id] });
    await publishUnread(userId);
    res.json({ success: true });
  });

  /**
   * @openapi
   * /plugin-api/alerts/items:
   *   delete:
   *     summary: Clear the caller's alerts
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: query
   *         name: read
   *         description: Only clear alerts already read.
   *         schema:
   *           type: boolean
   *     responses:
   *       200:
   *         description: How many alerts were removed.
   */
  router.delete("/items", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const removed = await repository.clearItems(
      userId,
      req.query.read === "true",
    );
    for (const item of removed) await announcements.forget(userId, item);
    stream.publish(userId, "removed", { ids: removed.map((item) => item.id) });
    await publishUnread(userId);
    res.json({ removed: removed.length });
  });

  /**
   * @openapi
   * /plugin-api/alerts/categories:
   *   get:
   *     summary: List the sources and categories of the caller's alerts
   *     description: For building delivery rules.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: Source and category pairs.
   */
  router.get("/categories", async (_req: Request, res: Response) => {
    res.json(await repository.listCategories(actor(ctx)));
  });

  /**
   * @openapi
   * /plugin-api/alerts/meta:
   *   get:
   *     summary: What channel types this server can use
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The channel types and whether email is set up.
   */
  router.get("/meta", async (_req: Request, res: Response) => {
    res.json({
      emailAvailable: (await senders.smtp()) !== null,
      channelTypes: CREATABLE_CHANNEL_TYPES,
    });
  });

  registerChannelRoutes(router, { ctx, repository, senders });
  registerMailRoutes(router, senders);
  registerMaintenanceRoutes(router, { ctx, timed, maintenance, stream });

  const readRule = async (
    userId: string,
    body: Record<string, unknown>,
  ): Promise<{ error: string } | Omit<AlertRule, "id">> => {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name) return { error: "name is required" };
    const match =
      typeof body.match === "string" && body.match.trim()
        ? body.match.trim().slice(0, 128)
        : "*";
    const minSeverity = isSeverity(body.minSeverity)
      ? body.minSeverity
      : "warning";
    const owned = new Set(
      (await repository.listChannels(userId)).map((channel) => channel.id),
    );
    const channelIds = [...new Set(idList(body.channelIds))];
    if (channelIds.length === 0) {
      return { error: "Pick at least one channel" };
    }
    const escalateChannelId = positiveInt(body.escalateChannelId);
    if ([...channelIds, escalateChannelId].some((id) => id && !owned.has(id))) {
      return { error: "Unknown channel" };
    }
    const repeatMinutes = Math.min(positiveInt(body.repeatMinutes) ?? 0, 1440);
    return {
      repeatMinutes,
      repeatCount: repeatMinutes
        ? Math.min(positiveInt(body.repeatCount) ?? 0, 20)
        : 0,
      escalateChannelId: repeatMinutes ? escalateChannelId : null,
      name: name.slice(0, 100),
      match,
      minSeverity,
      channelIds,
      enabled: body.enabled !== false,
    };
  };

  /** Read links in this person's messages point where they are now. */
  const rememberAddress = (userId: string, req: Request) =>
    readLinks.remember(userId, getRequestBaseUrl(req));

  /**
   * @openapi
   * /plugin-api/alerts/rules:
   *   get:
   *     summary: List the caller's delivery rules
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The rules.
   */
  router.get("/rules", async (_req: Request, res: Response) => {
    res.json(await repository.listRules(actor(ctx)));
  });

  /**
   * @openapi
   * /plugin-api/alerts/rules:
   *   post:
   *     summary: Create a delivery rule
   *     description: Sends every alert whose category matches and whose severity is at least minSeverity to the listed channels.
   *     tags:
   *       - Alerts
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, channelIds]
   *             properties:
   *               name:
   *                 type: string
   *               match:
   *                 type: string
   *                 description: '"*", "automations.*" or an exact category.'
   *               minSeverity:
   *                 type: string
   *                 enum: [info, success, warning, critical]
   *               channelIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *               enabled:
   *                 type: boolean
   *               repeatMinutes:
   *                 type: integer
   *                 description: Repeat until read. 0 is off.
   *               repeatCount:
   *                 type: integer
   *               escalateChannelId:
   *                 type: integer
   *                 nullable: true
   *                 description: Sent here if still unread after the repeats.
   *     responses:
   *       201:
   *         description: The new rule.
   *       400:
   *         description: The rule is not valid.
   */
  router.post("/rules", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const input = await readRule(
      userId,
      (req.body ?? {}) as Record<string, unknown>,
    );
    if ("error" in input) return res.status(400).json(input);
    const id = await repository.createRule(userId, input);
    await rememberAddress(userId, req);
    res.status(201).json({ id, ...input });
  });

  /**
   * @openapi
   * /plugin-api/alerts/rules/{id}:
   *   put:
   *     summary: Update a delivery rule
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     requestBody:
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             properties:
   *               name:
   *                 type: string
   *               match:
   *                 type: string
   *                 description: '"*", "automations.*" or an exact category.'
   *               minSeverity:
   *                 type: string
   *                 enum: [info, success, warning, critical]
   *               channelIds:
   *                 type: array
   *                 items:
   *                   type: integer
   *               enabled:
   *                 type: boolean
   *               repeatMinutes:
   *                 type: integer
   *                 description: Repeat until read. 0 is off.
   *               repeatCount:
   *                 type: integer
   *               escalateChannelId:
   *                 type: integer
   *                 description: Sent here if still unread after the repeats.
   *     responses:
   *       200:
   *         description: The updated rule.
   *       400:
   *         description: The rule is not valid.
   *       404:
   *         description: No such rule for the caller.
   */
  router.put("/rules/:id", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    if (!id) return res.status(404).json({ error: "Rule not found" });
    const input = await readRule(
      userId,
      (req.body ?? {}) as Record<string, unknown>,
    );
    if ("error" in input) return res.status(400).json(input);
    if (!(await repository.updateRule(userId, id, input))) {
      return res.status(404).json({ error: "Rule not found" });
    }
    await rememberAddress(userId, req);
    res.json({ id, ...input });
  });

  /**
   * @openapi
   * /plugin-api/alerts/rules/{id}:
   *   delete:
   *     summary: Delete a delivery rule
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: id
   *         required: true
   *         schema:
   *           type: integer
   *     responses:
   *       200:
   *         description: Deleted.
   *       404:
   *         description: No such rule for the caller.
   */
  router.delete("/rules/:id", async (req: Request, res: Response) => {
    const id = positiveInt(req.params.id);
    const deleted = id ? await repository.deleteRule(actor(ctx), id) : false;
    if (!deleted) return res.status(404).json({ error: "Rule not found" });
    res.json({ success: true });
  });

  registerDeviceRoutes(router, { ctx, repository });
  registerBrowserRoutes(router, {
    ctx,
    repository,
    vapidKeys: deps.vapidKeys,
  });
}

import type { Request, Response, Router } from "express";
import {
  CHANNEL_TYPES,
  CREATABLE_CHANNEL_TYPES,
  LINKED_CHANNEL_TYPES,
  type ChannelType,
} from "../../../types/alerts/types.js";
import type { FeatureContext } from "../types.js";
import { deliverToChannels } from "./send.js";
import { dropGone } from "./browsers.js";
import type { AlertsRepository } from "./repository.js";
import type { SenderDeps } from "./channels/types.js";
import { validateChannelConfig } from "./senders.js";
import { maskConfig, mergeConfig } from "./channel-secrets.js";
import type { ChannelDetail } from "../../../types/alerts/types.js";
import { positiveInt } from "./route-values.js";
import { readSummary, readWindow } from "./time-values.js";
import type {
  SummarySettings,
  WeeklyWindow,
} from "../../../types/alerts/types.js";
import { actor } from "../shared/requests.js";

function forBrowser(channel: ChannelDetail | null) {
  if (!channel) return channel;
  const { config, saved, hints } = maskConfig(channel.type, channel.config);
  return { ...channel, config, saved, hints };
}

function isChannelType(value: unknown): value is ChannelType {
  return (CHANNEL_TYPES as readonly string[]).includes(String(value));
}

interface ChannelInput {
  name?: string;
  type?: ChannelType;
  config?: Record<string, unknown>;
  enabled?: boolean;
  quiet?: WeeklyWindow | null;
  summary?: SummarySettings | null;
}

/** The places a user's alerts can be sent to. */
export function registerChannelRoutes(
  router: Router,
  {
    ctx,
    repository,
    senders,
  }: {
    ctx: FeatureContext;
    repository: AlertsRepository;
    senders: SenderDeps;
  },
): void {
  /**
   * @openapi
   * /plugin-api/alerts/channels:
   *   get:
   *     summary: List the caller's channels
   *     description: Without their config.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The channels.
   */
  router.get("/channels", async (_req: Request, res: Response) => {
    res.json(await repository.listChannels(actor(ctx)));
  });

  /**
   * @openapi
   * /plugin-api/alerts/channels/{id}:
   *   get:
   *     summary: Get one of the caller's channels with its config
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
   *         description: The channel.
   *       404:
   *         description: No such channel for the caller.
   */
  router.get("/channels/:id", async (req: Request, res: Response) => {
    const id = positiveInt(req.params.id);
    const channel = id ? await repository.getChannel(actor(ctx), id) : null;
    if (!channel) return res.status(404).json({ error: "Channel not found" });
    res.json(forBrowser(channel));
  });

  const readChannel = (
    body: Record<string, unknown>,
    partial: boolean,
  ):
    | { error: string }
    | ChannelInput => {
    const out: ChannelInput = {};
    if (body.name !== undefined || !partial) {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name) return { error: "name is required" };
      out.name = name.slice(0, 100);
    }
    if (body.type !== undefined || !partial) {
      // Phones and browsers come only from their own routes.
      if (
        !isChannelType(body.type) ||
        (!partial && LINKED_CHANNEL_TYPES.includes(body.type))
      ) {
        return {
          error: `type must be one of ${CREATABLE_CHANNEL_TYPES.join(", ")}`,
        };
      }
      out.type = body.type;
    }
    if (body.config !== undefined || !partial) {
      if (
        !body.config ||
        typeof body.config !== "object" ||
        Array.isArray(body.config)
      ) {
        return { error: "config is required" };
      }
      out.config = body.config as Record<string, unknown>;
    }
    if (body.enabled !== undefined) out.enabled = body.enabled !== false;
    // null turns it off.
    if (body.quiet !== undefined) {
      out.quiet = body.quiet === null ? null : readWindow(body.quiet);
      if (body.quiet !== null && !out.quiet) {
        return { error: "The quiet hours are not valid" };
      }
    }
    if (body.summary !== undefined) {
      out.summary = body.summary === null ? null : readSummary(body.summary);
      if (body.summary !== null && !out.summary) {
        return { error: "The summary settings are not valid" };
      }
    }
    return out;
  };

  /**
   * @openapi
   * /plugin-api/alerts/channels:
   *   post:
   *     summary: Create a channel
   *     tags:
   *       - Alerts
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [name, type, config]
   *             properties:
   *               name:
   *                 type: string
   *               type:
   *                 type: string
   *                 enum: [webhook, ntfy, discord, telegram, slack, teams, gotify, pushover, matrix, email]
   *               config:
   *                 type: object
   *               enabled:
   *                 type: boolean
   *               quiet:
   *                 type: object
   *                 nullable: true
   *                 description: Quiet hours, days (0 is Sunday), from and to as HH:MM, and a time zone.
   *               summary:
   *                 type: object
   *                 nullable: true
   *                 description: every (daily or weekly), day, time, zone, urgent and sendEmpty.
   *     responses:
   *       201:
   *         description: The new channel.
   *       400:
   *         description: The channel is not valid.
   */
  router.post("/channels", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const input = readChannel(
      (req.body ?? {}) as Record<string, unknown>,
      false,
    );
    if ("error" in input) return res.status(400).json(input);
    const problem = validateChannelConfig(input.type!, input.config!);
    if (problem) return res.status(400).json({ error: problem });
    const id = await repository.createChannel(userId, {
      name: input.name!,
      type: input.type!,
      config: input.config!,
      enabled: input.enabled,
      quiet: input.quiet,
      summary: input.summary,
    });
    res.status(201).json(forBrowser(await repository.getChannel(userId, id)));
  });

  /**
   * @openapi
   * /plugin-api/alerts/channels/{id}:
   *   put:
   *     summary: Update a channel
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
   *               type:
   *                 type: string
   *                 enum: [webhook, ntfy, discord, telegram, slack, teams, gotify, pushover, matrix, email]
   *               config:
   *                 type: object
   *               enabled:
   *                 type: boolean
   *               quiet:
   *                 type: object
   *                 nullable: true
   *                 description: Quiet hours, days (0 is Sunday), from and to as HH:MM, and a time zone.
   *               summary:
   *                 type: object
   *                 nullable: true
   *                 description: every (daily or weekly), day, time, zone, urgent and sendEmpty.
   *     responses:
   *       200:
   *         description: The updated channel.
   *       400:
   *         description: The channel is not valid.
   *       404:
   *         description: No such channel for the caller.
   */
  router.put("/channels/:id", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    const existing = id ? await repository.getChannel(userId, id) : null;
    if (!id || !existing) {
      return res.status(404).json({ error: "Channel not found" });
    }
    const input = readChannel(
      (req.body ?? {}) as Record<string, unknown>,
      true,
    );
    if ("error" in input) return res.status(400).json(input);
    const type = input.type ?? existing.type;
    if (
      type !== existing.type &&
      (LINKED_CHANNEL_TYPES.includes(type) ||
        LINKED_CHANNEL_TYPES.includes(existing.type))
    ) {
      return res.status(400).json({
        error:
          existing.type === "webpush"
            ? "A browser channel can not change type"
            : "A mobile channel can not change type",
      });
    }
    // A browser channel is only filled in by the browser itself.
    if (type === "webpush") input.config = undefined;
    if (input.config !== undefined) {
      input.config = mergeConfig(
        type,
        input.config,
        existing.type,
        existing.config,
      );
    }
    if (input.config !== undefined || input.type !== undefined) {
      const problem = validateChannelConfig(
        type,
        input.config ?? existing.config,
      );
      if (problem) return res.status(400).json({ error: problem });
    }
    await repository.updateChannel(userId, id, input);
    res.json(forBrowser(await repository.getChannel(userId, id)));
  });

  /**
   * @openapi
   * /plugin-api/alerts/channels/{id}:
   *   delete:
   *     summary: Delete a channel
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
   *         description: No such channel for the caller.
   */
  router.delete("/channels/:id", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    const existing = id ? await repository.getChannel(userId, id) : null;
    if (!id || !existing) {
      return res.status(404).json({ error: "Channel not found" });
    }
    const ruleId = positiveInt(existing.config.ruleId);
    if (LINKED_CHANNEL_TYPES.includes(existing.type) && ruleId) {
      await repository.deleteRule(userId, ruleId);
    }
    await repository.deleteChannel(userId, id);
    res.json({ success: true });
  });

  /**
   * @openapi
   * /plugin-api/alerts/channels/{id}/test:
   *   post:
   *     summary: Send a test alert to a channel
   *     description: Takes the same path a real alert does, private network opt-in included.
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
   *         description: Whether the channel accepted it, with the error when it did not.
   *       404:
   *         description: No such channel for the caller.
   */
  router.post("/channels/:id/test", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const id = positiveInt(req.params.id);
    const channel = id
      ? (await repository.deliverableChannels(userId)).find(
          (candidate) => candidate.id === id,
        )
      : undefined;
    if (!channel) return res.status(404).json({ error: "Channel not found" });
    const [result] = await deliverToChannels(
      [channel],
      {
        title: "Termix",
        body: "This is a test alert from Termix.",
        severity: "info",
        category: "alerts.test",
        source: ctx.id,
        context: { sourceName: "Test", triggerType: "test" },
      },
      senders,
      (gone) => dropGone(repository, userId, gone),
    );
    res.json(
      result.ok ? { success: true } : { success: false, error: result.error },
    );
  });
}

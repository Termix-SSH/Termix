import type { Request, Response, Router } from "express";
import {
  isSeverity,
  type BrowserPush,
  type Severity,
} from "../../../types/alerts/types.js";
import { getActorSessionId } from "../../plugins/actor.js";
import { actor } from "../shared/requests.js";
import type { FeatureContext } from "../types.js";
import { removeBrowser } from "./browsers.js";
import { oneAtATime } from "../../utils/limiter.js";
import type { AlertsRepository, DeliverableChannel } from "./repository.js";
import { positiveInt } from "./route-values.js";
import { validateChannelConfig } from "./senders.js";
import type { VapidKeys } from "./web-push.js";

const INSTALL_ID = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_BROWSERS = 20;

type Subscription = { endpoint: string; p256dh: string; auth: string };

interface Claim {
  userId: string;
  sessionId: string;
  installId: string;
  subscription: Subscription;
  body: Record<string, unknown>;
}

async function browsersOf(repository: AlertsRepository, userId: string) {
  return (await repository.deliverableChannels(userId)).filter(
    (channel) => channel.type === "webpush",
  );
}

async function ruleOf(
  repository: AlertsRepository,
  userId: string,
  config: Record<string, unknown>,
) {
  const id = positiveInt(config.ruleId) ?? 0;
  return (await repository.listRules(userId)).find((rule) => rule.id === id);
}

/** The channel as the request leaves it. Fields left out keep their value. */
function nextChannel(claim: Claim, existing: DeliverableChannel | undefined) {
  const { body, installId, sessionId, subscription } = claim;
  const name =
    (typeof body.name === "string" ? body.name.trim().slice(0, 100) : "") ||
    existing?.name ||
    "Browser";
  const enabled =
    typeof body.enabled === "boolean"
      ? body.enabled
      : (existing?.enabled ?? true);
  const config: Record<string, unknown> = {
    ...subscription,
    installId,
    sessionId,
    hideContent:
      typeof body.hideContent === "boolean"
        ? body.hideContent
        : existing?.config?.hideContent === true,
    ruleId: existing?.config?.ruleId,
  };
  return { name, type: "webpush" as const, config, enabled };
}

/** Creates or updates the browser's own rule and gives back its severity. */
async function saveRule(
  repository: AlertsRepository,
  claim: Claim,
  channelId: number,
  channel: ReturnType<typeof nextChannel>,
): Promise<Severity> {
  const { userId, body } = claim;
  const rule = await ruleOf(repository, userId, channel.config);
  const minSeverity: Severity = isSeverity(body.minSeverity)
    ? body.minSeverity
    : (rule?.minSeverity ?? "warning");
  const ruleInput = {
    name: `Browser: ${channel.name}`.slice(0, 100),
    match: rule?.match ?? "*",
    minSeverity,
    channelIds: rule?.channelIds.includes(channelId)
      ? rule.channelIds
      : [channelId],
    enabled: rule?.enabled ?? true,
    repeatMinutes: rule?.repeatMinutes ?? 0,
    repeatCount: rule?.repeatCount ?? 0,
    escalateChannelId: rule?.escalateChannelId ?? null,
  };
  if (rule) {
    await repository.updateRule(userId, rule.id, ruleInput);
  } else {
    channel.config.ruleId = await repository.createRule(userId, ruleInput);
    await repository.updateChannel(userId, channelId, {
      config: channel.config,
    });
  }
  return minSeverity;
}

/** Saves a browser's subscription. Null when the address is someone else's. */
async function saveBrowser(
  repository: AlertsRepository,
  claim: Claim,
): Promise<BrowserPush | null> {
  const { userId, installId, subscription } = claim;
  // A push address is one browser profile. Whoever holds its keys has that
  // browser, so their claim replaces the last one.
  const claimed = (await repository.channelsOfType("webpush")).filter(
    (channel) => channel.config?.endpoint === subscription.endpoint,
  );
  const taken = claimed.some(
    (channel) =>
      channel.userId !== userId &&
      (channel.config?.p256dh !== subscription.p256dh ||
        channel.config?.auth !== subscription.auth),
  );
  if (taken) return null;

  const mine = await browsersOf(repository, userId);
  const existing = mine.find(
    (channel) => channel.config?.installId === installId,
  );
  for (const channel of claimed) {
    if (channel.id !== existing?.id) {
      await removeBrowser(repository, channel.userId, channel);
    }
  }

  const channel = nextChannel(claim, existing);
  let channelId: number;
  if (existing) {
    channelId = existing.id;
    const { name, config, enabled } = channel;
    await repository.updateChannel(userId, channelId, {
      name,
      config,
      enabled,
    });
  } else {
    // Old ones nobody came back to make room.
    const spare = Math.max(0, mine.length - MAX_BROWSERS + 1);
    for (const old of mine.slice(0, spare)) {
      await removeBrowser(repository, userId, old);
    }
    channelId = await repository.createChannel(userId, channel);
  }

  return {
    installId,
    channelId,
    name: channel.name,
    enabled: channel.enabled,
    minSeverity: await saveRule(repository, claim, channelId, channel),
    hideContent: channel.config.hideContent === true,
  };
}

/** Browsers that get alerts, each a channel with a rule of its own. */
export function registerBrowserRoutes(
  router: Router,
  {
    ctx,
    repository,
    vapidKeys,
  }: {
    ctx: FeatureContext;
    repository: AlertsRepository;
    vapidKeys: () => Promise<VapidKeys>;
  },
): void {
  const describe = async (
    userId: string,
    channel: DeliverableChannel,
  ): Promise<BrowserPush> => {
    const config = channel.config ?? {};
    const rule = await ruleOf(repository, userId, config);
    return {
      installId: String(config.installId ?? ""),
      channelId: channel.id,
      name: channel.name,
      enabled: channel.enabled,
      minSeverity: rule?.minSeverity ?? "warning",
      hideContent: config.hideContent === true,
    };
  };

  /**
   * @openapi
   * /plugin-api/alerts/browsers/key:
   *   get:
   *     summary: The server's Web Push public key
   *     description: A browser subscribes with it. Made on first use.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The key, base64url.
   */
  router.get("/browsers/key", async (_req: Request, res: Response) => {
    res.json({ key: (await vapidKeys()).publicKey });
  });

  /**
   * @openapi
   * /plugin-api/alerts/browsers:
   *   get:
   *     summary: List the caller's browsers that get alerts
   *     description: Push addresses and keys are never returned.
   *     tags:
   *       - Alerts
   *     responses:
   *       200:
   *         description: The browsers.
   */
  router.get("/browsers", async (_req: Request, res: Response) => {
    const userId = actor(ctx);
    const browsers = await browsersOf(repository, userId);
    res.json(
      await Promise.all(browsers.map((channel) => describe(userId, channel))),
    );
  });

  /**
   * @openapi
   * /plugin-api/alerts/browsers/{installId}:
   *   put:
   *     summary: Turn on or update alerts for a browser
   *     description: Makes a webpush channel and a rule that sends alerts at or above minSeverity to it. Fields left out keep their value. Signing out removes it.
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: installId
   *         required: true
   *         schema:
   *           type: string
   *     requestBody:
   *       required: true
   *       content:
   *         application/json:
   *           schema:
   *             type: object
   *             required: [endpoint, keys]
   *             properties:
   *               endpoint:
   *                 type: string
   *                 description: The https address the browser's push service gave.
   *               keys:
   *                 type: object
   *                 properties:
   *                   p256dh:
   *                     type: string
   *                   auth:
   *                     type: string
   *               name:
   *                 type: string
   *               enabled:
   *                 type: boolean
   *               minSeverity:
   *                 type: string
   *                 enum: [info, success, warning, critical]
   *               hideContent:
   *                 type: boolean
   *                 description: Push only that there is a new alert.
   *     responses:
   *       200:
   *         description: The browser.
   *       400:
   *         description: The request is not valid.
   *       409:
   *         description: The push address belongs to someone else.
   */
  router.put("/browsers/:installId", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const sessionId = getActorSessionId() ?? "";
    const installId = String(req.params.installId ?? "");
    if (!INSTALL_ID.test(installId)) {
      return res.status(400).json({ error: "installId is not valid" });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const keys = (body.keys ?? {}) as Record<string, unknown>;
    const subscription = {
      endpoint: String(body.endpoint ?? ""),
      p256dh: String(keys.p256dh ?? ""),
      auth: String(keys.auth ?? ""),
    };
    const problem = validateChannelConfig("webpush", subscription);
    if (problem) return res.status(400).json({ error: problem });

    // One queue for all: two users can claim the same push address.
    const browser = await oneAtATime("browsers", () =>
      saveBrowser(repository, {
        userId,
        sessionId,
        installId,
        subscription,
        body,
      }),
    );
    if (!browser) {
      return res
        .status(409)
        .json({ error: "This push address is already in use" });
    }
    res.json(browser);
  });

  /**
   * @openapi
   * /plugin-api/alerts/browsers/{installId}:
   *   delete:
   *     summary: Turn off alerts for a browser
   *     description: Removes its channel and its rule. Answers 200 when it was already gone.
   *     tags:
   *       - Alerts
   *     parameters:
   *       - in: path
   *         name: installId
   *         required: true
   *         schema:
   *           type: string
   *     responses:
   *       200:
   *         description: Removed, or was not there.
   *       400:
   *         description: The install id is not valid.
   */
  router.delete("/browsers/:installId", async (req: Request, res: Response) => {
    const userId = actor(ctx);
    const installId = String(req.params.installId ?? "");
    if (!INSTALL_ID.test(installId)) {
      return res.status(400).json({ error: "installId is not valid" });
    }
    await oneAtATime("browsers", async () => {
      for (const channel of await browsersOf(repository, userId)) {
        if (channel.config?.installId === installId) {
          await removeBrowser(repository, userId, channel);
        }
      }
    });
    res.json({ success: true });
  });
}

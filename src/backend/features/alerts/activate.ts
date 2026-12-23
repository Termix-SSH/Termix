import { readCoreSetting } from "../../plugins/settings.js";
import type { FeatureContext } from "../types.js";
import { createAnnouncements, REFRESH_MS } from "./announcements.js";
import { TOPIC_ALERT_FIRED, createHub } from "./hub.js";
import { readSmtp, sendMail } from "./mail.js";
import { createAlertsRepository } from "./repository.js";
import { registerRoutes } from "./routes.js";
import { registerOperations } from "./operations.js";
import type { SenderDeps } from "./channels/types.js";
import { ALERTS_TOPIC, createAlertStream } from "./stream.js";
import { serveMail } from "../../notify/mail.js";
import { userEvents } from "../../http/user-events.js";

/** The admin allowlist of private hosts a channel may reach. */
const PRIVATE_ALLOWLIST_KEY = "notification_private_endpoint_allowlist";
const PRUNE_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function parseAllowlist(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value)
      ? value
          .filter((entry): entry is string => typeof entry === "string")
          .map((entry) => entry.trim().toLowerCase())
          .filter(Boolean)
      : [];
  } catch {
    return [];
  }
}

export async function activate(ctx: FeatureContext) {
  const repository = await createAlertsRepository(ctx.db, ctx.secrets);
  const stream = createAlertStream();
  ctx.disposables.add(() => stream.closeAll());

  const senders: SenderDeps = {
    fetch: ctx.fetch,
    privateAllowlist: async () =>
      parseAllowlist(await readCoreSetting(PRIVATE_ALLOWLIST_KEY)),
    smtp: () => readSmtp(ctx),
    sendMail,
  };
  ctx.disposables.add(
    serveMail({
      ready: async () => (await readSmtp(ctx)) !== null,
      send: async (message) => {
        const smtp = await readSmtp(ctx);
        if (!smtp) throw new Error("No mail server is set up");
        await sendMail(smtp, message);
      },
    }),
  );
  const announcements = createAnnouncements(ctx, repository, {
    onAdded: async (userId, added) => {
      for (const item of added) stream.publish(userId, "item", item);
      stream.publish(userId, "unread", {
        count: await repository.unreadCount(userId),
      });
    },
  });

  // What core's shared stream (/events) sends first on the alerts topic.
  ctx.disposables.add(
    userEvents.setHello(ALERTS_TOPIC, async (userId) => {
      const count = await repository.unreadCount(userId);
      setImmediate(() => {
        void announcements.sync(userId).catch(() => {});
      });
      return [{ event: "unread", data: { count } }];
    }),
  );

  ctx.notify.serve(
    createHub({
      repository,
      stream,
      senders,
      onFired: (event) => ctx.events.emit(TOPIC_ALERT_FIRED, event),
    }),
  );
  registerOperations(ctx, repository);

  registerRoutes(ctx.http.router(), {
    ctx,
    repository,
    stream,
    senders,
    announcements,
  });

  ctx.events.on("user.data_wiped", async (payload) => {
    const userId = (payload as { userId?: string } | undefined)?.userId;
    if (userId) await repository.wipeUser(userId);
  });

  const prune = async () => {
    const days = Number(await ctx.settings.get("retentionDays"));
    const keep = Number.isFinite(days) && days >= 1 ? days : 90;
    await repository.pruneItems(
      new Date(Date.now() - keep * DAY_MS).toISOString(),
    );
  };
  ctx.schedule.after(60_000, prune);
  ctx.schedule.every(PRUNE_MS, prune, { id: "prune" });

  // Users with the app open get a new announcement without reloading.
  ctx.schedule.every(
    REFRESH_MS,
    async () => {
      if ((await ctx.settings.get<boolean>("announcements")) === false) return;
      await announcements.refresh();
      for (const userId of stream.users()) await announcements.sync(userId);
    },
    { id: "announcements" },
  );
}

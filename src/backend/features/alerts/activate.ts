import { readCoreSetting } from "../../plugins/settings.js";
import type { FeatureContext } from "../types.js";
import { createAnnouncements, REFRESH_MS } from "./announcements.js";
import { createDelivery } from "./delivery.js";
import { createHostKeyAlerts, createMaintenanceDeps } from "./hosts.js";
import { TOPIC_ALERT_FIRED, createHub, firedEvent } from "./hub.js";
import { createMaintenance } from "./maintenance.js";
import { createReadLinks } from "./read-link.js";
import { createVapidStore } from "./web-push.js";
import { forgetBrowsers } from "./browsers.js";
import { onSessionsEnded } from "../../auth/session-ended.js";
import { createTimedRepository } from "./timed-repository.js";
import { TOPIC_PROBLEM_RESOLVED } from "../shared/problems.js";
import { readSmtp, sendMail } from "./mail.js";
import { createAlertsRepository } from "./repository.js";
import { registerRoutes } from "./routes.js";
import { READ_PATH } from "./read-routes.js";
import { registerOperations } from "./operations.js";
import type { SenderDeps } from "./channels/types.js";
import type { AlertItem } from "../../../types/alerts/types.js";
import { ALERTS_TOPIC, createAlertStream } from "./stream.js";
import { serveMail } from "../../notify/mail.js";
import { userEvents } from "../../http/user-events.js";
import { provideMaintenanceWindows } from "../../hosts/maintenance.js";
import { TOPICS } from "../../plugins/events.js";
import {
  isElectronIpcAvailable,
  requestFromElectronMain,
} from "../../utils/electron-ipc-bridge.js";
import { getActiveUserId } from "../../sync/accounts.js";
import { getLink } from "../../sync/client/link-store.js";
import { remoteFetch } from "../../sync/client/http.js";
import { createCurrentHostResolutionRepository } from "../../database/repositories/factory.js";
import { createDesktopAlerts, type DesktopAlertsDeps } from "./desktop.js";

/** The admin allowlist of private hosts a channel may reach. */
const PRIVATE_ALLOWLIST_KEY = "notification_private_endpoint_allowlist";
const PRUNE_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const TICK_MS = 60_000;
const LINK_CHECK_MS = 30_000;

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

/** What the desktop app's notifications read, all from this computer. */
function desktopDeps(
  ctx: FeatureContext,
  repository: Awaited<ReturnType<typeof createAlertsRepository>>,
): DesktopAlertsDeps {
  return {
    send: requestFromElectronMain,
    activeUserId: getActiveUserId,
    level: (userId) => ctx.settings.getUser(userId, "popups"),
    channels: async (userId) =>
      (await repository.deliverableChannels(userId)).filter(
        (channel) => channel.enabled,
      ),
    link: () => getLink(),
    fetchLinked: async (link, path, signal) => {
      const response = await remoteFetch(link, path, { signal });
      return {
        ok: response.ok,
        body: response.body,
        json: () => response.json(),
      };
    },
    localHostId: (syncId, userId) =>
      createCurrentHostResolutionRepository().findHostIdBySyncIdForUser(
        syncId,
        userId,
      ),
  };
}

export async function activate(ctx: FeatureContext) {
  const repository = await createAlertsRepository(ctx.db, ctx.secrets);
  const stream = createAlertStream();
  ctx.disposables.add(() => stream.closeAll());
  if (isElectronIpcAvailable()) {
    const desktop = createDesktopAlerts(desktopDeps(ctx, repository));
    // Every new alert and unread count goes through this one call.
    const { publish } = stream;
    stream.publish = (userId, event, data) => {
      publish(userId, event, data);
      void desktop.published(userId, event, data).catch(() => {});
    };
    ctx.schedule.every(LINK_CHECK_MS, () => desktop.follow(), {
      id: "desktop-link",
    });
    ctx.disposables.add(() => desktop.close());
  }

  const vapidKeys = createVapidStore(ctx);
  const senders: SenderDeps = {
    fetch: ctx.fetch,
    webPush: {
      keys: vapidKeys,
      // Core's fetch takes bytes; the plugin type only says strings.
      post: (url, { headers, body }) =>
        ctx.fetch(url, {
          method: "POST",
          headers,
          body: body as unknown as string,
          timeoutMs: 30_000,
        }),
    },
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

  const timed = createTimedRepository(ctx.db);
  const maintenance = createMaintenance(createMaintenanceDeps(timed));
  ctx.disposables.add(
    provideMaintenanceWindows((hostId, from, to) =>
      maintenance.intervals(hostId, from, to),
    ),
  );
  const readLinks = await createReadLinks(ctx);
  const fired = (userId: string, item: AlertItem) =>
    ctx.events.emit(TOPIC_ALERT_FIRED, firedEvent(userId, item));
  const delivery = createDelivery({
    repository,
    timed,
    stream,
    senders,
    maintenance,
    readLink: readLinks.url,
    mayPush: (userId) => ctx.rbac.hasFor(userId, "use"),
    onReleased: fired,
    onError: (message, error) =>
      ctx.log.warn(
        `${message}: ${error instanceof Error ? error.message : String(error)}`,
      ),
  });
  const hub = createHub({
    repository,
    stream,
    delivery,
    maintenance,
    onFired: (event) => ctx.events.emit(TOPIC_ALERT_FIRED, event),
  });
  ctx.notify.serve(hub);
  ctx.schedule.every(TICK_MS, () => delivery.tick(), { id: "delivery" });

  // Sources that send no recovery alert say a trouble ended this way.
  ctx.events.on(TOPIC_PROBLEM_RESOLVED, async (payload) => {
    const key = (payload as { key?: unknown } | undefined)?.key;
    if (typeof key === "string" && key) {
      await repository.resolveEverywhere(key);
    }
  });
  const hostKeys = createHostKeyAlerts(repository, hub);
  ctx.events.on(TOPICS.hostKeyChanged, hostKeys.changed);
  ctx.events.on(TOPICS.hostKeyUpdated, hostKeys.accepted);
  registerOperations(ctx, repository);

  // A signed "mark as read" link works without a login.
  const router = ctx.http.router({ public: [READ_PATH], publicRateLimit: 30 });
  registerRoutes(router, {
    ctx,
    repository,
    stream,
    senders,
    announcements,
    vapidKeys,
    timed,
    maintenance,
    readLinks,
  });

  // Signing out, or being signed out, stops the browser it came from.
  ctx.disposables.add(
    onSessionsEnded((ended) => {
      void forgetBrowsers(repository, ended).catch((error) =>
        ctx.log.warn(
          `A signed out browser was not removed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }),
  );

  ctx.events.on("user.data_wiped", async (payload) => {
    const userId = (payload as { userId?: string } | undefined)?.userId;
    if (userId) await repository.wipeUser(userId);
  });

  const prune = async () => {
    const days = Number(await ctx.settings.get("retentionDays"));
    const keep = Number.isFinite(days) && days >= 1 ? days : 90;
    const before = new Date(Date.now() - keep * DAY_MS).toISOString();
    await repository.pruneItems(before);
    await timed.pruneMaintenance(before);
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

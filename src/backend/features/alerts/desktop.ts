/**
 * The desktop app's alerts as system notifications: those of its own backend
 * and those of the linked server. This side knows what the person wants to
 * hear (their popup level, quiet hours, maintenance); the main process knows
 * whether a window is in front and whether the app is locked.
 */

import { severityRank } from "../../../types/alerts/types.js";
import type { AlertItem } from "../../../types/alerts/types.js";
import { routeAlert, type RouteChannel } from "./routing.js";

export type Origin = "local" | "linked";

/** The same trouble seen on both servers shows once. */
const TWIN_MS = 5 * 60_000;
const MAX_REMEMBERED = 500;
const MAX_EVENT = 100_000;

export interface LinkedTarget {
  serverUrl: string;
  sessionToken: string | null;
}

export interface DesktopAlertsDeps {
  send: (channel: string, payload: unknown) => Promise<unknown>;
  activeUserId: () => Promise<string | null>;
  /** The person's "show popups for" choice. */
  level: (userId: string) => Promise<unknown>;
  /** Their enabled channels here, for the quiet hours set on them. */
  channels: (userId: string) => Promise<RouteChannel[]>;
  link: () => Promise<LinkedTarget | null>;
  fetchLinked: (
    link: LinkedTarget,
    path: string,
    signal?: AbortSignal,
  ) => Promise<{
    ok: boolean;
    body: unknown;
    json: () => Promise<unknown>;
  }>;
  localHostId: (syncId: string, userId: string) => Promise<number | null>;
  now?: () => number;
}

/** Whether the level and the quiet hours let this one through. */
export function wantsSystemAlert(
  item: Pick<AlertItem, "severity" | "muted">,
  level: unknown,
  channels: RouteChannel[],
  now: number,
): boolean {
  if (item.muted || level === "off") return false;
  const least = level === "all" || level === "critical" ? level : "warning";
  if (least !== "all" && severityRank(item.severity) < severityRank(least)) {
    return false;
  }
  const route = routeAlert({
    now,
    step: "new",
    severity: item.severity,
    muted: false,
    channels,
  });
  return route.quiet.length === 0;
}

function remember<T>(set: Set<T>, value: T): void {
  set.add(value);
  if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value as T);
}

/** The events of a server sent stream, one block at a time. */
export async function readEvents(
  body: AsyncIterable<Uint8Array>,
  onEvent: (event: string, data: unknown) => Promise<void> | void,
): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true }).replaceAll("\r", "");
    let end;
    while ((end = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: ?(.*)$/m.exec(block)?.[1];
      const data = /^data: ?(.*)$/m.exec(block)?.[1];
      if (!event || data === undefined) continue;
      try {
        await onEvent(event, JSON.parse(data));
      } catch {
        // One bad event must not end the stream.
      }
    }
    if (buffer.length > MAX_EVENT) buffer = "";
  }
}

export function createDesktopAlerts(deps: DesktopAlertsDeps) {
  const now = deps.now ?? Date.now;
  // An item is published again as its deliveries come in.
  const seen = new Set<string>();
  const recent = new Map<string, { at: number; origin: Origin }>();
  let stream: { key: string; controller: AbortController } | null = null;

  function send(channel: string, payload: unknown): void {
    void deps.send(channel, payload).catch(() => {});
  }

  function twin(item: AlertItem, origin: Origin): boolean {
    const key = JSON.stringify([item.category, item.title, item.body ?? ""]);
    const before = recent.get(key);
    if (before && before.origin !== origin && now() - before.at < TWIN_MS) {
      return true;
    }
    recent.delete(key);
    recent.set(key, { at: now(), origin });
    if (recent.size > MAX_REMEMBERED) {
      recent.delete(recent.keys().next().value as string);
    }
    return false;
  }

  async function offer(
    userId: string,
    origin: Origin,
    item: AlertItem,
    from: {
      channels: () => Promise<RouteChannel[]>;
      hostId: () => Promise<number | null>;
    },
  ): Promise<void> {
    const id = `${origin}:${item.id}`;
    if (seen.has(id) || item.muted || item.readAt) return;
    remember(seen, id);
    const wanted = wantsSystemAlert(
      item,
      await deps.level(userId),
      await from.channels(),
      now(),
    );
    if (!wanted || twin(item, origin)) return;
    send("system-notification", {
      origin,
      title: item.title,
      body: item.body ?? "",
      severity: item.severity,
      hostId: await from.hostId().catch(() => null),
    });
  }

  /** Read somewhere: nothing of it has to stay on screen. */
  function read(origin: Origin, data: unknown): void {
    if ((data as { count?: unknown } | null)?.count === 0) {
      send("system-notification-clear", { origin });
    }
  }

  /** What the desktop's own backend just told this user's pages. */
  async function published(
    userId: string,
    event: string,
    data: unknown,
  ): Promise<void> {
    if (userId !== (await deps.activeUserId())) return;
    if (event === "unread") read("local", data);
    if (event !== "item") return;
    const item = data as AlertItem;
    const hostId = Number(
      (item.context as { hostId?: unknown } | null)?.hostId,
    );
    await offer(userId, "local", item, {
      channels: () => deps.channels(userId),
      hostId: async () =>
        Number.isSafeInteger(hostId) && hostId > 0 ? hostId : null,
    });
  }

  /** The quiet hours live with the server that sends the alert. */
  async function linkedChannels(link: LinkedTarget): Promise<RouteChannel[]> {
    const response = await deps.fetchLinked(
      link,
      "/plugin-api/alerts/channels",
    );
    if (!response.ok) return [];
    const channels = await response.json();
    return Array.isArray(channels)
      ? channels
          .filter((channel) => channel?.enabled)
          .map((channel) => ({
            id: Number(channel.id),
            quiet: channel.quiet ?? null,
            summary: null,
          }))
      : [];
  }

  /** The linked server's host id means nothing here; its sync id does. */
  async function hostOfLinked(
    link: LinkedTarget,
    item: AlertItem,
    userId: string,
  ): Promise<number | null> {
    const remoteId = Number(
      (item.context as { hostId?: unknown } | null)?.hostId,
    );
    if (!Number.isSafeInteger(remoteId) || remoteId <= 0) return null;
    const response = await deps.fetchLinked(link, `/host/db/host/${remoteId}`);
    if (!response.ok) return null;
    const syncId = ((await response.json()) as { syncId?: unknown }).syncId;
    return typeof syncId === "string" && syncId
      ? deps.localHostId(syncId, userId)
      : null;
  }

  async function watch(
    userId: string,
    link: LinkedTarget,
    signal: AbortSignal,
  ): Promise<void> {
    const since = now();
    const response = await deps.fetchLinked(
      link,
      "/plugin-api/alerts/stream",
      signal,
    );
    if (!response.ok || !response.body) return;
    await readEvents(
      response.body as AsyncIterable<Uint8Array>,
      async (event, data) => {
        if (event === "unread") read("linked", data);
        if (event !== "item") return;
        const item = data as AlertItem;
        // An update of an older alert is not news.
        if (!(Date.parse(item.createdAt) >= since - TWIN_MS)) return;
        await offer(userId, "linked", item, {
          channels: () => linkedChannels(link),
          hostId: () => hostOfLinked(link, item, userId),
        });
      },
    );
  }

  function close(): void {
    stream?.controller.abort();
    stream = null;
  }

  return {
    published,

    /** Keeps one stream to the linked server open. Called now and then. */
    async follow(): Promise<void> {
      const userId = await deps.activeUserId();
      const link = userId ? await deps.link() : null;
      if (!userId || !link?.sessionToken) {
        close();
        return;
      }
      const key = `${userId}|${link.serverUrl}|${link.sessionToken}`;
      if (stream?.key === key) return;
      close();
      const controller = new AbortController();
      const current = { key, controller };
      stream = current;
      void watch(userId, link, controller.signal)
        // Dropped or refused: the next call opens it again.
        .catch(() => {})
        .finally(() => {
          if (stream === current) stream = null;
        });
    },

    close,
  };
}

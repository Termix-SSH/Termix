/**
 * What waited goes out: alerts a window or quiet hours held, the daily and
 * weekly summaries, and another try of sends that failed.
 */

import type { AlertItem, DeliveryResult } from "../../../types/alerts/types.js";
import {
  RETRY_MINUTES,
  type DeliveryDeps,
  type Sender,
} from "./delivery-send.js";
import type { DeliverableChannel } from "./repository.js";
import { summaryDue } from "./routing.js";
import { formatSummary, type SummaryKind } from "./summary.js";
import type { HeldRow } from "./timed-repository.js";
import { inWindow } from "./windows.js";

/** How far back an unresolved problem still counts as open. */
const OPEN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function groupBy<T>(rows: T[], key: (row: T) => unknown): T[][] {
  const groups = new Map<unknown, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return [...groups.values()];
}

/** Runs every entry; one that fails does not stop the rest. */
export async function runEach<T>(
  list: T[],
  run: (entry: T) => Promise<void>,
  onError: DeliveryDeps["onError"],
) {
  for (const entry of list) {
    try {
      await run(entry);
    } catch (error) {
      onError?.("A held or repeated alert failed", error);
    }
  }
}

export function createHeldRelease(
  deps: DeliveryDeps,
  sender: Sender,
  alerts: {
    muted: (item: AlertItem) => Promise<boolean>;
    route: (
      userId: string,
      item: AlertItem,
      channelIds: number[],
    ) => Promise<unknown>;
  },
) {
  const { repository, timed, stream } = deps;
  const { enabledChannels, push, send } = sender;
  const { muted, route } = alerts;
  const clock = deps.now ?? Date.now;

  /** Alerts a window held: sent now if the trouble is still there. */
  async function releaseMaintenance(rows: HeldRow[]): Promise<void> {
    const { userId, itemId } = rows[0];
    const drop = () => timed.dropHeld(rows.map((row) => Number(row.id)));
    const item = await repository.getItem(userId, itemId);
    // Only a problem can still be there; anything else stays in the history.
    if (
      !item ||
      item.readAt ||
      typeof item.context?.problemKey !== "string" ||
      (await repository.isResolved(userId, itemId))
    ) {
      return drop();
    }
    if (await muted(item)) return;
    await drop();
    await repository.unmute(userId, itemId);
    const released = { ...item, muted: false };
    stream.publish(userId, "item", released);
    deps.onReleased?.(userId, released);
    stream.publish(userId, "unread", {
      count: await repository.unreadCount(userId),
    });
    await route(
      userId,
      released,
      rows.flatMap((row) =>
        row.channelId == null ? [] : [Number(row.channelId)],
      ),
    );
  }

  async function heldItems(userId: string, rows: HeldRow[]) {
    const items: AlertItem[] = [];
    for (const row of rows) {
      const item = await repository.getItem(userId, row.itemId);
      if (item) items.push(item);
    }
    return items;
  }

  /** Summaries that failed, by channel. A restart tries them again at once. */
  const failed = new Map<number, { tries: number; notBefore: number }>();

  const waitingAfterFailure = (channelId: number) =>
    (failed.get(channelId)?.notBefore ?? 0) > clock();

  /** Whether a summary that just went out is worth putting back. */
  function tryAgain(channelId: number, results: DeliveryResult[]): boolean {
    const tries = failed.get(channelId)?.tries ?? 0;
    if (!results.some((r) => r.retry) || tries >= RETRY_MINUTES.length) {
      failed.delete(channelId);
      return false;
    }
    const notBefore = clock() + RETRY_MINUTES[tries] * 60_000;
    failed.set(channelId, { tries: tries + 1, notBefore });
    return true;
  }

  async function holdAgain(
    userId: string,
    kind: "quiet" | "summary",
    channelId: number,
    rows: HeldRow[],
  ): Promise<void> {
    for (const row of rows) {
      await timed.hold(userId, row.itemId, kind, [channelId]);
    }
  }

  async function sendSummary(
    userId: string,
    channel: DeliverableChannel,
    kind: SummaryKind,
    items: AlertItem[],
    open: AlertItem[],
  ): Promise<DeliveryResult[]> {
    return push(
      userId,
      [channel],
      {
        ...formatSummary(kind, items, open),
        category: "alerts.summary",
        source: "alerts",
        link: { tab: "alerts" },
      },
      null,
    );
  }

  /** Quiet hours are over: what waited goes as one message. */
  async function releaseQuiet(rows: HeldRow[]): Promise<void> {
    const { userId } = rows[0];
    const channelId = Number(rows[0].channelId);
    const [channel] = await enabledChannels(userId, [channelId]);
    if (channel?.quiet && inWindow(channel.quiet, clock())) return;
    if (waitingAfterFailure(channelId)) return;
    await timed.dropHeld(rows.map((row) => Number(row.id)));
    if (!channel) return;
    const items = (await heldItems(userId, rows)).filter((i) => !i.readAt);
    if (!items.length) return;
    const open: AlertItem[] = [];
    for (const item of items) {
      if (
        typeof item.context?.problemKey === "string" &&
        !(await repository.isResolved(userId, item.id))
      ) {
        open.push(item);
      }
    }
    // Nobody has seen these, so their repeats start over from here.
    for (const item of items) {
      await timed.delayFollowups(userId, item.id, clock());
    }
    if (items.length === 1) {
      await send(userId, items[0], [channel]);
      return;
    }
    const results = await sendSummary(userId, channel, "quiet", items, open);
    if (tryAgain(channelId, results)) {
      await holdAgain(userId, "quiet", channelId, rows);
    }
  }

  async function summaries(): Promise<void> {
    const rows = await timed.listHeld("summary");
    const now = clock();
    for (const { userId, channelId } of await timed.summaryChannels()) {
      const [channel] = await enabledChannels(userId, [channelId]);
      if (!channel?.summary) continue;
      const since = Date.parse(channel.lastSummaryAt ?? channel.createdAt);
      if (!summaryDue(channel.summary, since, now)) continue;
      if (channel.quiet && inWindow(channel.quiet, now)) continue;
      if (waitingAfterFailure(channelId)) continue;
      const mine = rows.filter((row) => Number(row.channelId) === channelId);
      await timed.setLastSummary(channelId, new Date(now).toISOString());
      await timed.dropHeld(mine.map((row) => Number(row.id)));
      const items = await heldItems(userId, mine);
      const open = await repository.openProblems(
        userId,
        new Date(now - OPEN_DAYS * DAY_MS).toISOString(),
      );
      if (!items.length && !open.length && !channel.summary.sendEmpty) continue;
      const results = await sendSummary(
        userId,
        channel,
        channel.summary.every,
        items,
        open,
      );
      if (tryAgain(channelId, results)) {
        await timed.setLastSummary(channelId, new Date(since).toISOString());
        await holdAgain(userId, "summary", channelId, mine);
      }
    }
    // Held for a channel that no longer summarizes, or is gone.
    for (const group of groupBy(rows, (row) => row.channelId)) {
      const { userId } = group[0];
      const channelId = Number(group[0].channelId);
      const [channel] = await enabledChannels(userId, [channelId]);
      if (channel?.summary) continue;
      await timed.dropHeld(group.map((row) => Number(row.id)));
      for (const item of await heldItems(userId, group)) {
        if (channel && !item.readAt) await send(userId, item, [channel]);
      }
    }
  }

  /** Another go at a send that failed, if it still matters. */
  async function retry(row: HeldRow, tried: number): Promise<void> {
    await timed.dropHeld([Number(row.id)]);
    const { userId, itemId } = row;
    const item = await repository.getItem(userId, itemId);
    if (!item || item.readAt) return;
    // The recovery has its own message, so the trouble is old news.
    if (
      typeof item.context?.problemKey === "string" &&
      (await repository.isResolved(userId, itemId))
    ) {
      return;
    }
    const channels = await enabledChannels(userId, [Number(row.channelId)]);
    await send(userId, item, channels, { tried });
  }

  async function retries(): Promise<void> {
    for (const [index, minutes] of RETRY_MINUTES.entries()) {
      const due = (await timed.listHeld(`retry${index + 1}`)).filter(
        (row) => Date.parse(row.createdAt) + minutes * 60_000 <= clock(),
      );
      await runEach(due, (row) => retry(row, index + 1), deps.onError);
    }
  }

  return { releaseMaintenance, releaseQuiet, summaries, retries };
}

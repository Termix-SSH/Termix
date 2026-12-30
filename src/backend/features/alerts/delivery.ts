/**
 * Gets a stored alert to its channels: now, later or in a summary (see
 * routing.ts), then repeats it until someone reads it.
 */

import {
  LINKED_CHANNEL_TYPES,
  matchesCategory,
  severityRank,
  type AlertItem,
  type DeliveryResult,
} from "../../../types/alerts/types.js";
import { deliverToChannels } from "./send.js";
import { dropGone, removeBrowser } from "./browsers.js";
import type { OutgoingAlert, SenderDeps } from "./channels/types.js";
import { outagePlanned } from "../../hosts/maintenance.js";
import type { Maintenance } from "./maintenance.js";
import type { AlertsRepository, DeliverableChannel } from "./repository.js";
import {
  advanceFollowup,
  followupStep,
  routeAlert,
  summaryDue,
} from "./routing.js";
import type { AlertStream } from "./stream.js";
import { formatSummary, type SummaryKind } from "./summary.js";
import type {
  FollowupRow,
  HeldRow,
  TimedRepository,
} from "./timed-repository.js";
import { inWindow } from "./windows.js";

/** How far back an unresolved problem still counts as open. */
const OPEN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after each failure the next try comes. After the last, none. */
const RETRY_MINUTES = [1, 5, 30];

export interface DeliveryDeps {
  repository: AlertsRepository;
  timed: TimedRepository;
  stream: AlertStream;
  senders: SenderDeps;
  maintenance: Maintenance;
  /** A link that marks the alert read, or null when no address is known. */
  readLink: (userId: string, itemId: number) => Promise<string | null>;
  now?: () => number;
  /** Whether they may still have alerts pushed to their browsers. */
  mayPush?: (userId: string) => Promise<boolean>;
  /** An alert a window held is now counted. */
  onReleased?: (userId: string, item: AlertItem) => void;
  onError?: (message: string, error: unknown) => void;
}

export function hostIdOf(
  context: Record<string, unknown> | null | undefined,
): number | null {
  const hostId = Number(context?.hostId);
  return Number.isInteger(hostId) && hostId > 0 ? hostId : null;
}

function outgoing(item: AlertItem): OutgoingAlert {
  return {
    itemId: item.id,
    title: item.title,
    body: item.body ?? "",
    severity: item.severity,
    resolved: typeof item.context?.resolvesKey === "string",
    category: item.category,
    source: item.source,
    link: item.link,
    context: item.context,
  };
}

function groupBy<T>(rows: T[], key: (row: T) => unknown): T[][] {
  const groups = new Map<unknown, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return [...groups.values()];
}

export function createDelivery(deps: DeliveryDeps) {
  const { repository, timed, stream, senders, maintenance } = deps;
  const clock = deps.now ?? Date.now;

  async function muted(item: AlertItem): Promise<boolean> {
    const hostId = hostIdOf(item.context);
    if (hostId === null) return false;
    return (
      outagePlanned(hostId, clock()) ||
      !!(await maintenance.mutedBy(hostId, clock()))
    );
  }

  async function enabledChannels(
    userId: string,
    ids: Iterable<number>,
  ): Promise<DeliverableChannel[]> {
    const wanted = new Set(ids);
    if (!wanted.size) return [];
    return (await repository.deliverableChannels(userId)).filter(
      (channel) => channel.enabled && wanted.has(channel.id),
    );
  }

  /** Browsers of someone who lost access are forgotten, not pushed to. */
  async function allowed(
    userId: string,
    channels: DeliverableChannel[],
  ): Promise<DeliverableChannel[]> {
    if (
      !channels.some((c) => c.type === "webpush") ||
      !deps.mayPush ||
      (await deps.mayPush(userId))
    ) {
      return channels;
    }
    for (const channel of channels) {
      if (channel.type === "webpush") {
        await removeBrowser(repository, userId, channel);
      }
    }
    return channels.filter((c) => c.type !== "webpush");
  }

  /** Sends, leaving the read link off the apps, which have their own way. */
  async function push(
    userId: string,
    channels: DeliverableChannel[],
    alert: OutgoingAlert,
    link: string | null,
  ): Promise<DeliveryResult[]> {
    const gone = (channel: DeliverableChannel) =>
      dropGone(repository, userId, channel);
    const targets = await allowed(userId, channels);
    const app = (c: DeliverableChannel) =>
      LINKED_CHANNEL_TYPES.includes(c.type);
    const results: DeliveryResult[] = [];
    const linked = link
      ? { ...alert, body: `${alert.body}\n\nMark as read: ${link}`.trim() }
      : alert;
    for (const [group, message] of [
      [targets.filter(app), alert],
      [targets.filter((c) => !app(c)), linked],
    ] as const) {
      results.push(...(await deliverToChannels(group, message, senders, gone)));
    }
    return results;
  }

  /** Sends a stored alert and notes on it how each channel went. */
  async function send(
    userId: string,
    item: AlertItem,
    channels: DeliverableChannel[],
    options: {
      link?: string | null;
      title?: string;
      /** How many retries came before this send. */
      tried?: number;
    } = {},
  ): Promise<DeliveryResult[]> {
    if (!channels.length) return [];
    const results = await push(
      userId,
      channels,
      { ...outgoing(item), title: options.title ?? item.title },
      options.link ?? null,
    );
    const tried = options.tried ?? 0;
    if (tried < RETRY_MINUTES.length) {
      const again = results.filter((r) => r.retry).map((r) => r.channelId);
      await timed.hold(userId, item.id, `retry${tried + 1}`, again);
    }
    const stored = await repository.getItem(userId, item.id);
    if (!stored) return results;
    // The latest result of each channel.
    const byChannel = new Map(
      [...(stored.deliveries ?? []), ...results].map((r) => [r.channelId, r]),
    );
    const deliveries = [...byChannel.values()];
    await repository.setDeliveries(item.id, deliveries);
    stream.publish(userId, "item", { ...stored, deliveries });
    return results;
  }

  async function rulesFor(userId: string, alerts: AlertItem[]) {
    return (await repository.listRules(userId)).filter(
      (rule) =>
        rule.enabled &&
        alerts.some(
          (alert) =>
            severityRank(alert.severity) >= severityRank(rule.minSeverity) &&
            matchesCategory(rule.match, alert.category),
        ),
    );
  }

  /**
   * A new alert, or one let out of a maintenance window. `channelIds` are the
   * ones the sender named on top of the user's rules. A recovery is given the
   * `problem` it ends, and goes where that went.
   */
  async function route(
    userId: string,
    item: AlertItem,
    channelIds: number[],
    problem?: AlertItem | null,
  ): Promise<DeliveryResult[]> {
    const rules = await rulesFor(userId, problem ? [item, problem] : [item]);
    const channels = await enabledChannels(userId, [
      ...channelIds,
      ...rules.flatMap((r) => r.channelIds),
      ...(problem?.deliveries ?? []).map((sent) => sent.channelId),
    ]);
    const now = clock();
    const plan = routeAlert({
      now,
      step: "new",
      severity: problem?.severity ?? item.severity,
      muted: !!item.muted,
      channels,
      // Nobody needs reminding that something is fine again.
      rules: typeof item.context?.resolvesKey === "string" ? [] : rules,
    });
    if (plan.muted) {
      await timed.hold(userId, item.id, "maintenance", [null, ...channelIds]);
      return [];
    }
    await timed.hold(userId, item.id, "quiet", plan.quiet);
    await timed.hold(userId, item.id, "summary", plan.summary);
    for (const followup of plan.followups) {
      await timed.addFollowup(
        userId,
        item.id,
        followup,
        now + followup.everyMinutes * 60_000,
      );
    }
    const link = plan.followups.length
      ? await deps.readLink(userId, item.id)
      : null;
    return send(
      userId,
      item,
      channels.filter((c) => plan.send.includes(c.id)),
      { link },
    );
  }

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
      await each(due, (row) => retry(row, index + 1));
    }
  }

  async function followUp(followup: FollowupRow): Promise<void> {
    const { userId, itemId } = followup;
    const item = await repository.getItem(userId, itemId);
    const step = followupStep(followup);
    if (
      !step ||
      !item ||
      item.readAt ||
      (await repository.isResolved(userId, itemId))
    ) {
      return timed.dropFollowup(followup.id);
    }
    const channels = await enabledChannels(
      userId,
      step === "repeat"
        ? followup.channelIds
        : [followup.escalateChannelId as number],
    );
    const now = clock();
    const plan = routeAlert({
      now,
      step,
      severity: item.severity,
      muted: await muted(item),
      channels,
    });
    const { send: ids, next } = advanceFollowup(followup, plan, now);
    // Saved first, so a restart can't send the same repeat twice.
    if (next) await timed.updateFollowup(followup.id, next);
    else await timed.dropFollowup(followup.id);
    await send(
      userId,
      item,
      channels.filter((c) => ids.includes(c.id)),
      {
        link: await deps.readLink(userId, itemId),
        title: `Unread: ${item.title}`,
      },
    );
  }

  async function each<T>(list: T[], run: (entry: T) => Promise<void>) {
    for (const entry of list) {
      try {
        await run(entry);
      } catch (error) {
        deps.onError?.("A held or repeated alert failed", error);
      }
    }
  }

  let running: Promise<void> | null = null;

  async function work(): Promise<void> {
    await each(
      groupBy(await timed.listHeld("maintenance"), (row) => row.itemId),
      releaseMaintenance,
    );
    await each(
      groupBy(await timed.listHeld("quiet"), (row) => row.channelId),
      releaseQuiet,
    );
    await summaries();
    await retries();
    await each(await timed.dueFollowups(clock()), followUp);
  }

  return {
    route,
    /** Lets out whatever is due. Called every minute. */
    tick(): Promise<void> {
      running ??= work().finally(() => {
        running = null;
      });
      return running;
    },
  };
}

export type Delivery = ReturnType<typeof createDelivery>;

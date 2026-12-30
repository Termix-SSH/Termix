/** Hands a message to a person's channels and notes how each one went. */

import {
  LINKED_CHANNEL_TYPES,
  type AlertItem,
  type DeliveryResult,
} from "../../../types/alerts/types.js";
import { deliverToChannels } from "./send.js";
import { dropGone, removeBrowser } from "./browsers.js";
import type { OutgoingAlert, SenderDeps } from "./channels/types.js";
import type { Maintenance } from "./maintenance.js";
import type { AlertsRepository, DeliverableChannel } from "./repository.js";
import type { AlertStream } from "./stream.js";
import type { TimedRepository } from "./timed-repository.js";

/** How long after each failure the next try comes. After the last, none. */
export const RETRY_MINUTES = [1, 5, 30];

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

export function createSender(deps: DeliveryDeps) {
  const { repository, timed, stream, senders } = deps;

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

  return { enabledChannels, push, send };
}

export type Sender = ReturnType<typeof createSender>;

import type {
  PluginNotification,
  PluginNotifyHub,
  PluginNotifyResult,
} from "../../plugins/sdk/backend.js";
import { fitText } from "./channels/values.js";
import {
  isSeverity,
  type AlertItem,
  type AlertLink,
} from "../../../types/alerts/types.js";
import { hostIdOf, type Delivery } from "./delivery.js";
import { mapLimit, oneAtATime } from "../../utils/limiter.js";
import { outagePlanned } from "../../hosts/maintenance.js";
import type { Maintenance } from "./maintenance.js";
import type { AlertsRepository } from "./repository.js";
import type { AlertStream } from "./stream.js";

/** One person's slow channel must not hold back everyone after them. */
const PEOPLE_AT_ONCE = 8;
const MAX_TITLE = 200;
const MAX_BODY = 4000;
const MAX_CONTEXT = 8000;
const TAB_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/** What other plugins hear when an alert is stored for someone. */
export interface AlertFiredEvent {
  userId: string;
  itemId: number;
  source: string;
  category: string;
  severity: string;
  title: string;
  hostId: number | null;
}

/** Topic other plugins (Automations) listen on. */
export const TOPIC_ALERT_FIRED = "plugin.alerts.fired";

interface HubDeps {
  repository: AlertsRepository;
  stream: AlertStream;
  delivery: Delivery;
  maintenance: Maintenance;
  /** Tells other plugins an alert was stored. */
  onFired?: (event: AlertFiredEvent) => void;
}

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? fitText(value.trim(), max) : "";
}

export function cleanLink(link: unknown): AlertLink | null {
  if (!link || typeof link !== "object") return null;
  const { tab, url } = link as Record<string, unknown>;
  const clean: AlertLink = {};
  if (typeof tab === "string" && TAB_ID.test(tab)) clean.tab = tab;
  if (typeof url === "string" && /^https?:\/\/\S+$/i.test(url.trim())) {
    clean.url = url.trim().slice(0, 2000);
  }
  return clean.tab || clean.url ? clean : null;
}

function cleanContext(context: unknown): Record<string, unknown> | null {
  if (!context || typeof context !== "object" || Array.isArray(context)) {
    return null;
  }
  try {
    const text = JSON.stringify(context);
    return text.length <= MAX_CONTEXT
      ? (JSON.parse(text) as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function firedEvent(userId: string, item: AlertItem): AlertFiredEvent {
  return {
    userId,
    itemId: item.id,
    source: item.source,
    category: item.category,
    severity: item.severity,
    title: item.title,
    hostId: hostIdOf(item.context),
  };
}

export function createHub(deps: HubDeps): PluginNotifyHub {
  const { repository, stream, delivery, maintenance, onFired } = deps;

  /** Nothing is stored while the same alert still waits to be read. */
  async function insertOnce(
    item: Parameters<AlertsRepository["insertItem"]>[0],
  ): Promise<AlertItem | null> {
    const { userId, dedupeKey, muted } = item;
    if (!dedupeKey) return repository.insertItem(item);
    // Two sends at once would both see nothing unread.
    return oneAtATime(`alert:${userId}:${dedupeKey}`, async () =>
      (await repository.hasUnreadWithKey(userId, dedupeKey, muted))
        ? null
        : repository.insertItem(item),
    );
  }

  async function deliverOne(
    userId: string,
    source: string,
    notification: PluginNotification,
    result: PluginNotifyResult,
  ): Promise<void> {
    const severity = isSeverity(notification.severity)
      ? notification.severity
      : "warning";
    const category = clip(notification.category, 128) || source;
    const dedupeKey = clip(notification.dedupeKey, 255) || null;
    const context = cleanContext(notification.context);
    // Sources name a trouble, and its recovery, so one can close the other.
    const resolves = clip(context?.resolvesKey, 255) || null;
    const problemKey = resolves ?? (clip(context?.problemKey, 255) || null);
    // A recovery follows the alert about the trouble, wherever that one went.
    const heard = resolves
      ? await repository.heardProblem(userId, resolves)
      : null;
    if (problemKey) {
      await repository.closeProblem(userId, problemKey, !!resolves);
    }
    const hostId = hostIdOf(context);
    const muted =
      !heard &&
      hostId !== null &&
      (outagePlanned(hostId) ||
        !!(await maintenance.mutedBy(hostId, Date.now())));
    const title = clip(notification.title, MAX_TITLE) || category;
    const body = clip(notification.body, MAX_BODY);
    const item = await insertOnce({
      userId,
      source,
      category,
      severity,
      title,
      body: body || null,
      link: cleanLink(notification.link),
      context,
      dedupeKey,
      muted,
      problemKey,
      resolved: !!resolves,
    });
    if (!item) return;
    result.recipients++;
    stream.publish(userId, "item", item);
    if (!muted) {
      onFired?.(firedEvent(userId, item));
      stream.publish(userId, "unread", {
        count: await repository.unreadCount(userId),
      });
    }

    const deliveries = await delivery.route(
      userId,
      item,
      (notification.channelIds ?? []).filter(Number.isInteger),
      heard,
    );
    for (const sent of deliveries) {
      if (sent.ok) result.delivered++;
      else {
        result.failures.push({
          channelId: sent.channelId,
          name: sent.name,
          error: sent.error ?? "",
        });
      }
    }
  }

  return {
    async deliver({ source, recipients, notification }) {
      const result: PluginNotifyResult = {
        recipients: 0,
        delivered: 0,
        failures: [],
      };
      const errors: unknown[] = [];
      await mapLimit(
        [...new Set(recipients)],
        PEOPLE_AT_ONCE,
        async (userId) => {
          // One person's failure must not keep it from everyone after them.
          try {
            await deliverOne(userId, source, notification, result);
          } catch (error) {
            errors.push(error);
          }
        },
      );
      if (errors.length > 0) throw errors[0];
      return result;
    },

    async channels(userId) {
      return (await repository.listChannels(userId)).map((channel) => ({
        id: channel.id,
        name: channel.name,
        type: channel.type,
        enabled: channel.enabled,
      }));
    },
  };
}

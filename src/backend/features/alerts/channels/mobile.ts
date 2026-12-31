import { PUSH_PLATFORMS } from "../../../../types/alerts/types.js";
import { readTextLimited } from "../../../utils/read-limited.js";
import type { Channel, OutgoingAlert } from "./types.js";
import {
  byteLength,
  fitText,
  HttpError,
  JSON_HEADERS,
  MAX_REPLY_BYTES,
  str,
} from "./values.js";

const EXPO_TOKEN = /^Expo(?:nent)?PushToken\[[^\]\s]{1,200}\]$/;

export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** The phone or browser no longer takes pushes, so the channel should stop. */
export class DeviceGoneError extends Error {
  constructor(message = "The phone is no longer registered for notifications") {
    super(message);
    this.name = "DeviceGoneError";
  }
}

/** The message Expo gets. Clipped so it stays under Expo's 4 KB limit. */
export function pushMessage(
  config: Record<string, unknown>,
  alert: OutgoingAlert,
): Record<string, unknown> {
  const urgent = alert.severity === "critical" || alert.severity === "warning";
  return {
    to: str(config.token),
    title: (alert.title || "Termix").slice(0, 150),
    body: fitText(alert.body || alert.title || "", 2500, byteLength),
    sound: "default",
    priority: urgent ? "high" : "normal",
    channelId: alert.severity === "critical" ? "alerts-critical" : "alerts",
    data: {
      itemId: alert.itemId,
      source: alert.source,
      category: alert.category.slice(0, 128),
      severity: alert.severity,
      accountKey: str(config.accountKey) || undefined,
      tab: alert.link?.tab,
    },
  };
}

export const mobile: Channel = {
  secrets: ["token"],
  check(config) {
    if (!EXPO_TOKEN.test(str(config.token)))
      return "mobile config requires an Expo push token";
    return (PUSH_PLATFORMS as readonly string[]).includes(str(config.platform))
      ? null
      : "mobile config requires a platform";
  },
  async send(config, alert, { deps }) {
    if (!str(config.token)) throw new Error("Phone is not set up");
    const response = await deps.fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { ...JSON_HEADERS, Accept: "application/json" },
      body: JSON.stringify([pushMessage(config, alert)]),
      timeoutMs: 30_000,
    });
    const text = await readTextLimited(response, MAX_REPLY_BYTES).catch(
      () => "",
    );
    let reply: {
      data?: Array<{
        status?: string;
        message?: string;
        details?: { error?: string };
      }>;
      errors?: Array<{ message?: string }>;
    } = {};
    try {
      reply = text ? JSON.parse(text) : {};
    } catch {
      // not JSON, the status below says enough
    }
    if (!response.ok) {
      const detail = reply.errors?.[0]?.message ?? text.slice(0, 200);
      throw new HttpError(
        response.status,
        `HTTP ${response.status} ${response.statusText}${detail ? `: ${detail}` : ""}`,
      );
    }
    const ticket = reply.data?.[0];
    if (ticket?.status === "error") {
      if (ticket.details?.error === "DeviceNotRegistered") {
        throw new DeviceGoneError();
      }
      throw new Error(ticket.message || "The push service refused the alert");
    }
  },
};

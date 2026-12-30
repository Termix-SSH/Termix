import { isIP } from "node:net";
import {
  isBlockedAddress,
  isMetadataAddress,
} from "../../../network/safe-outbound-fetch.js";
import { encryptPayload, vapidAuthorization } from "../web-push.js";
import { DeviceGoneError } from "./mobile.js";
import type { Channel, ChannelConfig, OutgoingAlert } from "./types.js";
import { HttpError, str } from "./values.js";

const MAX_ENDPOINT = 2048;

function bytes(value: unknown): Buffer {
  return /^[A-Za-z0-9_-]+$/.test(str(value))
    ? Buffer.from(str(value), "base64url")
    : Buffer.alloc(0);
}

/**
 * The address comes from the browser, so it has to look like a push service:
 * https, and not this machine or its network. The outbound guard checks what
 * a name resolves to when the push is sent.
 */
function endpointProblem(value: unknown): string | null {
  const endpoint = str(value);
  const bad = "webpush config requires an https address of a push service";
  if (!endpoint || endpoint.length > MAX_ENDPOINT) return bad;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return bad;
  }
  if (url.protocol !== "https:" || url.username || url.password) return bad;
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return bad;
  return isIP(host) && (isBlockedAddress(host) || isMetadataAddress(host))
    ? bad
    : null;
}

/** What the service worker gets. It shows its own words when hidden. */
function webPushPayload(
  config: ChannelConfig,
  alert: OutgoingAlert,
): Record<string, unknown> {
  const about = {
    id: alert.itemId,
    severity: alert.severity,
  };
  if (config.hideContent === true) return { ...about, hidden: true };
  return {
    ...about,
    title: (alert.title || "Termix").slice(0, 150),
    body: (alert.body || "").slice(0, 500),
  };
}

export const webpush: Channel = {
  secrets: ["endpoint", "p256dh", "auth", "sessionId"],
  check(config) {
    const problem = endpointProblem(config.endpoint);
    if (problem) return problem;
    const key = bytes(config.p256dh);
    return key.length === 65 && key[0] === 4 && bytes(config.auth).length === 16
      ? null
      : "webpush config requires the browser's keys";
  },
  async send(config, alert, { deps }) {
    if (!str(config.endpoint)) throw new Error("Browser is not set up");
    if (!deps.webPush) throw new Error("Browser push is not available");
    const keys = await deps.webPush.keys();
    const endpoint = str(config.endpoint);
    const urgent =
      alert.severity === "critical" || alert.severity === "warning";
    const response = await deps.webPush.post(endpoint, {
      headers: {
        Authorization: vapidAuthorization(keys, endpoint),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(24 * 60 * 60),
        Urgency: urgent ? "high" : "normal",
      },
      body: encryptPayload(
        Buffer.from(JSON.stringify(webPushPayload(config, alert))),
        { p256dh: str(config.p256dh), auth: str(config.auth) },
      ),
    });
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 404 || response.status === 410) {
      throw new DeviceGoneError(
        "This browser no longer takes notifications from Termix",
      );
    }
    if (!response.ok) {
      throw new HttpError(
        response.status,
        `The push service answered HTTP ${response.status}`,
      );
    }
  },
};

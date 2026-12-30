import type { Severity } from "../../../../types/alerts/types.js";
import type { Channel } from "./types.js";
import { JSON_HEADERS, fitText, linkUrl, str } from "./values.js";

const PUSHOVER_KEY = /^[A-Za-z0-9]{30}$/;

export const PUSHOVER_URL = "https://api.pushover.net/1/messages.json";

const PUSHOVER_PRIORITY: Record<Severity, number> = {
  info: -1,
  success: -1,
  warning: 0,
  critical: 1,
};

export const pushover: Channel = {
  secrets: ["token", "userKey"],
  check(config) {
    if (!PUSHOVER_KEY.test(str(config.token)))
      return "pushover config requires an application token";
    return PUSHOVER_KEY.test(str(config.userKey))
      ? null
      : "pushover config requires a user or group key";
  },
  async send(config, alert, { post }) {
    const token = str(config.token);
    const user = str(config.userKey);
    if (!token || !user) throw new Error("Pushover channel is not set up");
    const click = linkUrl(alert);
    await post(PUSHOVER_URL, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        token,
        user,
        title: (alert.title || "Termix").slice(0, 250),
        message: fitText(alert.body || alert.title || "Termix", 1024),
        priority: PUSHOVER_PRIORITY[alert.severity],
        // Cut short it would lead somewhere else, so a long one is left out.
        ...(click && click.length <= 512 ? { url: click } : {}),
      }),
    });
  },
};

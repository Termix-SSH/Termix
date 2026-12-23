import type { Severity } from "../../../../types/alerts/types.js";
import type { Channel } from "./types.js";
import { JSON_HEADERS, isHttp, linkUrl, str, urlOf } from "./values.js";

const GOTIFY_PRIORITY: Record<Severity, number> = {
  info: 2,
  success: 2,
  warning: 5,
  critical: 8,
};

export const gotify: Channel = {
  secrets: ["token"],
  check(config) {
    if (!isHttp(config.url))
      return "gotify config requires an http(s) server url";
    return str(config.token) ? null : "gotify config requires an app token";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    const token = str(config.token);
    if (!token) throw new Error("Gotify channel is missing an app token");
    const click = linkUrl(alert);
    await post(`${url.replace(/\/$/, "")}/message`, {
      method: "POST",
      headers: { ...JSON_HEADERS, "X-Gotify-Key": token },
      body: JSON.stringify({
        title: alert.title || "Termix",
        message: alert.body || alert.title || "Termix",
        priority: GOTIFY_PRIORITY[alert.severity],
        ...(click
          ? { extras: { "client::notification": { click: { url: click } } } }
          : {}),
      }),
    });
  },
};

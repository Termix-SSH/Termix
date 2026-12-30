import type { Severity } from "../../../../types/alerts/types.js";
import type { Channel } from "./types.js";
import {
  byteLength,
  fitText,
  isHttp,
  linkUrl,
  str,
  urlOf,
} from "./values.js";

const NTFY_PRIORITY: Record<Severity, number> = {
  info: 2,
  success: 2,
  warning: 3,
  critical: 5,
};

const NTFY_TAGS: Record<Severity, string> = {
  info: "information_source",
  success: "white_check_mark",
  warning: "warning",
  critical: "rotating_light",
};

const PLAIN_HEADER = /^[\x20-\x7e]*$/;

/** fetch sends header values as Latin-1, so anything else goes as RFC 2047. */
function headerText(value: string): string {
  return PLAIN_HEADER.test(value) && !value.startsWith("=?")
    ? value
    : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

export const ntfy: Channel = {
  secrets: ["token"],
  check(config) {
    if (!isHttp(config.url)) {
      return "ntfy config requires an http(s) url";
    }
    return str(config.topic) ? null : "ntfy config requires a topic";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    const topic = str(config.topic);
    if (!topic) throw new Error("ntfy channel is missing a topic");
    const headers: Record<string, string> = {
      Title: headerText(alert.title || "Termix"),
      Priority: String(NTFY_PRIORITY[alert.severity]),
      Tags: NTFY_TAGS[alert.severity],
    };
    const click = linkUrl(alert);
    if (click) {
      headers.Click = PLAIN_HEADER.test(click) ? click : new URL(click).href;
    }
    const token = str(config.token);
    if (token) headers.Authorization = `Bearer ${token}`;
    await post(`${url.replace(/\/$/, "")}/${encodeURIComponent(topic)}`, {
      method: "POST",
      headers,
      // A longer one arrives as a file attachment.
      body: fitText(alert.body || alert.title, 4000, byteLength),
    });
  },
};

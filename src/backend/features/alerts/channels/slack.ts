import type { Channel } from "./types.js";
import { JSON_HEADERS, linkUrl, str, urlOf } from "./values.js";

export function slackEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

const SLACK_WEBHOOK = /^https:\/\/hooks\.slack\.com\/.+/i;

export const slack: Channel = {
  secrets: ["url"],
  check(config) {
    return SLACK_WEBHOOK.test(str(config.url))
      ? null
      : "slack config requires a Slack webhook URL";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    const click = linkUrl(alert);
    const text = [
      `*${slackEscape(alert.title || "Termix")}*`,
      alert.body ? slackEscape(alert.body) : "",
      click ? `<${click}|Open in Termix>` : "",
    ]
      .filter(Boolean)
      .join("\n");
    await post(url, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ text }),
    });
  },
};

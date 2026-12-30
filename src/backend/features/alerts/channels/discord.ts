import type { Severity } from "../../../../types/alerts/types.js";
import type { Channel } from "./types.js";
import { JSON_HEADERS, fitText, linkUrl, str, urlOf } from "./values.js";

const DISCORD_COLORS: Record<Severity, number> = {
  info: 3447003,
  success: 3066993,
  warning: 16753920,
  critical: 15158332,
};

const DISCORD_WEBHOOK =
  /^https:\/\/(?:canary\.|ptb\.)?(?:discord\.com|discordapp\.com)\/api\/webhooks\/.+/i;

export const discord: Channel = {
  secrets: ["url"],
  check(config) {
    return DISCORD_WEBHOOK.test(str(config.url))
      ? null
      : "discord config requires a Discord webhook URL";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    const title = alert.title.trim() || "Termix";
    const embed: Record<string, unknown> = {
      title: title.slice(0, 256),
      description: fitText(alert.body ?? "", 4096) || undefined,
      color: DISCORD_COLORS[alert.severity],
      timestamp: new Date().toISOString(),
    };
    const click = linkUrl(alert);
    if (click) embed.url = click;
    const payload: Record<string, unknown> = {
      content: title.slice(0, 2000),
      allowed_mentions: { parse: [] },
      embeds: [embed],
    };
    if (str(config.username)) payload.username = str(config.username);
    if (str(config.avatar_url)) payload.avatar_url = str(config.avatar_url);
    await post(url, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    });
  },
};

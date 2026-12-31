import type { Severity } from "../../../../types/alerts/types.js";
import type { Channel, OutgoingAlert } from "./types.js";
import { JSON_HEADERS, linkUrl, str, urlOf } from "./values.js";

const TEAMS_STYLE: Record<Severity, string> = {
  info: "accent",
  success: "good",
  warning: "warning",
  critical: "attention",
};

/** An Adaptive Card, which Teams workflow webhooks take. */
function teamsCard(alert: OutgoingAlert): Record<string, unknown> {
  const click = linkUrl(alert);
  const body: Record<string, unknown>[] = [
    {
      type: "TextBlock",
      text: alert.title || "Termix",
      weight: "Bolder",
      size: "Medium",
      wrap: true,
      color: TEAMS_STYLE[alert.severity],
    },
  ];
  if (alert.body)
    body.push({ type: "TextBlock", text: alert.body, wrap: true });
  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.4",
          body,
          ...(click
            ? {
                actions: [
                  {
                    type: "Action.OpenUrl",
                    title: "Open in Termix",
                    url: click,
                  },
                ],
              }
            : {}),
        },
      },
    ],
  };
}

export const teams: Channel = {
  secrets: ["url"],
  check(config) {
    return /^https:\/\//i.test(str(config.url))
      ? null
      : "teams config requires an https webhook URL";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    await post(url, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(teamsCard(alert)),
    });
  },
};

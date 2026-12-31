import { slackEscape } from "./slack.js";
import type { Channel } from "./types.js";
import { JSON_HEADERS, isHttp, linkUrl, str, urlOf } from "./values.js";

const MATRIX_ROOM = /^![^:\s]+:[^\s]+$/;

function htmlEscape(text: string): string {
  return slackEscape(text).replace(/"/g, "&quot;");
}

export const matrix: Channel = {
  secrets: ["token"],
  check(config) {
    if (!isHttp(config.url))
      return "matrix config requires an http(s) homeserver url";
    if (!MATRIX_ROOM.test(str(config.roomId)))
      return "matrix config requires a room id like !abc:example.org";
    return str(config.token) ? null : "matrix config requires an access token";
  },
  async send(config, alert, { post }) {
    const url = urlOf(config);
    const token = str(config.token);
    const roomId = str(config.roomId);
    if (!token || !roomId) throw new Error("Matrix channel is not set up");
    const click = linkUrl(alert);
    const plain = [alert.title, alert.body, click].filter(Boolean).join("\n\n");
    const html = [
      `<strong>${htmlEscape(alert.title || "Termix")}</strong>`,
      alert.body ? htmlEscape(alert.body).replace(/\n/g, "<br>") : "",
      click ? `<a href="${htmlEscape(click)}">Open in Termix</a>` : "",
    ]
      .filter(Boolean)
      .join("<br><br>");
    const txn = `termix-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await post(
      `${url.replace(/\/$/, "")}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/send/m.room.message/${txn}`,
      {
        method: "PUT",
        headers: {
          ...JSON_HEADERS,
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          msgtype: "m.text",
          body: plain || "Termix",
          format: "org.matrix.custom.html",
          formatted_body: html,
        }),
      },
    );
  },
};

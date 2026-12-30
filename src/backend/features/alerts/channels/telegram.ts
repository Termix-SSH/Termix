import type { Channel } from "./types.js";
import { JSON_HEADERS, fitText, linkUrl, str } from "./values.js";

const TELEGRAM_TOKEN = /^\d+:[A-Za-z0-9_-]+$/;

const MAX_TEXT = 4096;

const TELEGRAM_CHAT = /^(?:-?\d+|@[A-Za-z0-9_]{4,})$/;

export const telegram: Channel = {
  secrets: ["token"],
  check(config) {
    if (!TELEGRAM_TOKEN.test(str(config.token)))
      return "telegram config requires a bot token from BotFather";
    return TELEGRAM_CHAT.test(str(config.chatId))
      ? null
      : "telegram config requires a chat id or @channel name";
  },
  async send(config, alert, { post }) {
    const token = str(config.token);
    const chatId = str(config.chatId);
    if (!token || !chatId) throw new Error("Telegram channel is not set up");
    // Telegram refuses a longer message, so the middle goes, not the links.
    const url = linkUrl(alert);
    const text = [
      fitText(
        [alert.title, alert.body].filter(Boolean).join("\n\n"),
        MAX_TEXT - (url ? url.length + 2 : 0),
      ),
      url,
    ]
      .filter(Boolean)
      .join("\n\n");
    await post(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        chat_id: chatId,
        text: text || "Termix",
        disable_web_page_preview: true,
      }),
    });
  },
};

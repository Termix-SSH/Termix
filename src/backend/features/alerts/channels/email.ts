import type { Channel } from "./types.js";
import { linkUrl, str } from "./values.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Longest address a mail server takes, checked before the pattern. */
const MAX_EMAIL_LENGTH = 254;

export function parseRecipients(value: unknown): string[] {
  return str(value)
    .split(/[,;\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function isEmailAddress(address: string): boolean {
  return address.length <= MAX_EMAIL_LENGTH && EMAIL.test(address);
}

export const email: Channel = {
  secrets: [],
  check(config) {
    const to = parseRecipients(config.to);
    if (to.length === 0) return "email config requires at least one address";
    return to.every(isEmailAddress)
      ? null
      : "email config has an invalid address";
  },
  async send(config, alert, { deps }) {
    const smtp = await deps.smtp();
    if (!smtp) throw new Error("Email is not set up on this server");
    const to = parseRecipients(config.to);
    if (to.length === 0) throw new Error("Channel has no email address");
    const url = linkUrl(alert);
    await deps.sendMail(smtp, {
      to,
      subject: `[Termix] ${alert.title}`,
      text: [alert.body || alert.title, url].filter(Boolean).join("\n\n"),
    });
  },
};

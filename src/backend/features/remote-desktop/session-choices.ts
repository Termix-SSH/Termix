import { withSound } from "../../../types/rdp-sound.js";
import type { RemoteProtocol } from "./retired-options.js";

export type SessionQuality = "auto" | "high" | "low";

const LOW_RDP: Record<string, unknown> = {
  "color-depth": 16,
  "enable-wallpaper": false,
  "enable-theming": false,
  "enable-font-smoothing": false,
  "enable-full-window-drag": false,
  "enable-desktop-composition": false,
  "enable-menu-animations": false,
};

export function readSessionQuality(value: unknown): SessionQuality {
  return value === "high" || value === "low" ? value : "auto";
}

/**
 * What the user picked in the session bar for this one connection. It can
 * only change picture quality and turn sound off, never anything else.
 */
export function withSessionChoices(
  config: Record<string, unknown>,
  protocol: RemoteProtocol,
  body: Record<string, unknown>,
): Record<string, unknown> {
  // RustDesk reads them in rustdeskSettings.
  if (protocol === "telnet" || protocol === "rustdesk") return config;
  const quality = readSessionQuality(body.quality);
  let next = config;
  if (quality === "high") {
    next = { ...next, "color-depth": protocol === "rdp" ? 32 : 24 };
  } else if (quality === "low") {
    next =
      protocol === "rdp"
        ? { ...next, ...LOW_RDP }
        : { ...next, "color-depth": 16 };
  }
  if (body.sound === false && protocol === "rdp") {
    next = withSound(next, "off");
  }
  return next;
}

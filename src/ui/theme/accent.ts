/**
 * The accent color someone picks over any theme. Kept where 26.12 kept it:
 * "termix-accent" in this browser, and the profile's accentColor when the
 * profile is synced, so a color picked before 27.1 comes back.
 */
import { createListeners } from "@/lib/listeners";
import { useSyncExternalStore } from "react";
import { contrastRatio } from "./contrast";
import { cleanColor } from "./theme-file";
import type { TokenValue } from "./tokens";

export const ACCENT_KEY = "termix-accent";

/** The swatches on the Look page. */
export const ACCENT_SWATCHES = [
  "#3574f0",
  "#6d5bd0",
  "#a855f7",
  "#db4c8f",
  "#e5484d",
  "#f59145",
  "#d4a72c",
  "#2da44e",
  "#14a3a3",
] as const;

/** An accent color: #rrggbb only. Anything else means no accent. */
export function cleanAccent(value: unknown): string | null {
  const color = cleanColor(value);
  return color && color.length === 7 ? color : null;
}

/**
 * White marks on the accent when they show well enough for a check mark
 * or an icon (3 to 1), else whichever of black and white reads better.
 */
export function readableOn(color: string): string {
  const white = contrastRatio(color, "#ffffff");
  if (white >= 3) return "#ffffff";
  return white >= contrastRatio(color, "#000000") ? "#ffffff" : "#000000";
}

/** Too close to the page to see, like white on a light theme. */
export function isFaintAccent(
  accent: string | null | undefined,
  background: string,
): boolean {
  const color = cleanAccent(accent);
  return !!color && contrastRatio(color, background.slice(0, 7)) < 2;
}

/**
 * The tokens an accent sets: the accent, its marks and the focus ring. A
 * faint one leaves the theme's focus ring, so the keyboard is never lost.
 */
export function accentTokens(
  accent: string | null | undefined,
  background: string,
): Record<string, TokenValue> {
  const color = cleanAccent(accent);
  if (!color) return {};
  const marks = { accent: color, "accent-fg": readableOn(color) };
  return isFaintAccent(color, background) ? marks : { ...marks, focus: color };
}

function readStored(): string | null {
  try {
    return cleanAccent(localStorage.getItem(ACCENT_KEY));
  } catch {
    return null;
  }
}

let current: string | null | undefined;
const listeners = createListeners();

export function getAccent(): string | null {
  if (current === undefined) current = readStored();
  return current;
}

/** Shows an accent now. Pass store to keep it in this browser too. */
export function setAccent(value: string | null, store = false): void {
  const next = cleanAccent(value);
  if (store) {
    try {
      if (next) localStorage.setItem(ACCENT_KEY, next);
      else localStorage.removeItem(ACCENT_KEY);
    } catch {
      // Blocked storage: it still shows until the page reloads.
    }
  }
  if (next === getAccent()) return;
  current = next;
  listeners.emit();
}

/** The picked accent, or null for the theme's own. */
export function useAccent(): string | null {
  return useSyncExternalStore(listeners.subscribe, getAccent, getAccent);
}

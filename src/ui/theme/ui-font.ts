/**
 * The interface font someone picks over any theme. Kept where 26.12 kept it:
 * "termix-ui-font" in this browser. 26.12 stored a font id there, so those
 * ids still read. The profile's uiFont keeps it across devices.
 * Values are untrusted: a font only reaches CSS as a quoted name from a
 * short safe set, or as one of our own stacks.
 */
import { useSyncExternalStore } from "react";
import { cleanFont } from "./theme-file";
import { UI_FONT } from "./tokens";
import type { TokenValue } from "./tokens";

export const UI_FONT_KEY = "termix-ui-font";
export const CUSTOM_PREFIX = "custom:";
export const MAX_FONT_NAME = 64;

/** The common stacks on the Look page. The theme's own is no value. */
export const UI_FONT_PRESETS = [
  { id: "inter", label: "Inter", stack: '"Inter", ' + UI_FONT },
  { id: "segoe-ui", label: "Segoe UI", stack: '"Segoe UI", ' + UI_FONT },
  { id: "roboto", label: "Roboto", stack: '"Roboto", ' + UI_FONT },
  { id: "ubuntu", label: "Ubuntu", stack: '"Ubuntu", ' + UI_FONT },
  {
    id: "monospace",
    label: "Monospace",
    stack:
      'ui-monospace, "SFMono-Regular", "Menlo", "Consolas", "Liberation Mono", monospace',
  },
] as const;

/** Font ids 26.12 saved, and what they come back as. */
const LEGACY: Record<string, string | null> = {
  "jetbrains-mono": null,
  "system-sans": null,
  "fira-code": CUSTOM_PREFIX + "Fira Code",
  "source-code-pro": CUSTOM_PREFIX + "Source Code Pro",
  "caskaydia-cove": CUSTOM_PREFIX + "Caskaydia Cove Nerd Font Mono",
};

/** Keeps only safe name characters, a plain start and a short length. */
export function cleanFontName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[^A-Za-z0-9 _.-]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, MAX_FONT_NAME)
    .trim();
  return name && cleanFont(`"${name}"`) ? name : null;
}

/**
 * A saved choice as a clean value: a preset id, "custom:<name>", or null
 * for the theme's own font. 26.12 ids are mapped. Anything else is null.
 */
export function cleanUiFont(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text in LEGACY && Object.hasOwn(LEGACY, text)) return LEGACY[text];
  if (UI_FONT_PRESETS.some((preset) => preset.id === text)) return text;
  if (text.startsWith(CUSTOM_PREFIX)) {
    const name = cleanFontName(text.slice(CUSTOM_PREFIX.length));
    return name ? CUSTOM_PREFIX + name : null;
  }
  return null;
}

/** The font list for a clean value, or null for the theme's own. */
export function uiFontStack(value: string | null | undefined): string | null {
  const clean = cleanUiFont(value);
  if (!clean) return null;
  const preset = UI_FONT_PRESETS.find((candidate) => candidate.id === clean);
  if (preset) return preset.stack;
  const name = clean.slice(CUSTOM_PREFIX.length);
  const quoted = cleanFont(`"${name}"`);
  return quoted ? `${quoted}, ${UI_FONT}` : null;
}

/** The tokens a font choice sets: font-ui only. */
export function uiFontTokens(
  value: string | null | undefined,
): Record<string, TokenValue> {
  const stack = uiFontStack(value);
  return stack ? { "font-ui": stack } : {};
}

function readStored(): string | null {
  try {
    return cleanUiFont(localStorage.getItem(UI_FONT_KEY));
  } catch {
    return null;
  }
}

let current: string | null | undefined;
const listeners = new Set<() => void>();

export function getUiFont(): string | null {
  if (current === undefined) current = readStored();
  return current;
}

/** Shows a font now. Pass store to keep it in this browser too. */
export function setUiFont(value: string | null, store = false): void {
  const next = cleanUiFont(value);
  if (store) {
    try {
      if (next) localStorage.setItem(UI_FONT_KEY, next);
      else localStorage.removeItem(UI_FONT_KEY);
    } catch {
      // Blocked storage: it still shows until the page reloads.
    }
  }
  if (next === getUiFont()) return;
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The picked font value, or null for the theme's own. */
export function useUiFont(): string | null {
  return useSyncExternalStore(subscribe, getUiFont, getUiFont);
}

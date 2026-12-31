/**
 * Which way the page reads. Only the layout follows it: terminals, code,
 * paths and addresses stay left to right (see theme/direction.css).
 */

import { useSyncExternalStore } from "react";

export type Direction = "ltr" | "rtl";

const RTL_LANGUAGES = new Set(["ar", "fa", "he", "ur"]);

/** Set by the gallery's ?dir=, so a look can be checked in any language. */
let forced: Direction | null = null;
const listeners = new Set<() => void>();

export function languageDirection(language: string): Direction {
  return RTL_LANGUAGES.has(language.split("-")[0].toLowerCase())
    ? "rtl"
    : "ltr";
}

export function isRtl(): boolean {
  return (
    typeof document !== "undefined" && document.documentElement.dir === "rtl"
  );
}

/** The page's direction, also after a language change. */
export function useDirection(): Direction {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (isRtl() ? "rtl" : "ltr"),
  );
}

/** 1 when a line runs to the right, -1 when it runs to the left. */
export function inlineSign(): 1 | -1 {
  return isRtl() ? -1 : 1;
}

/**
 * Swaps left and right in right to left. It turns a side as it looks on
 * screen into the side in reading order, and back.
 */
export function mirrored<T extends string>(side: T): T | "left" | "right" {
  if (!isRtl()) return side;
  if (side === "left") return "right";
  return side === "right" ? "left" : side;
}

/** An arrow key as a tree or list reads it: "ArrowRight" is deeper or next. */
export function mirroredKey(key: string): string {
  if (!isRtl()) return key;
  if (key === "ArrowLeft") return "ArrowRight";
  return key === "ArrowRight" ? "ArrowLeft" : key;
}

/** The side where a line ends, for parts that only know left and right. */
export function useEndSide(): "left" | "right" {
  return useDirection() === "rtl" ? "left" : "right";
}

/** Sets the page's language and direction. */
export function applyDocumentLanguage(language: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language;
  document.documentElement.dir = forced ?? languageDirection(language);
  for (const listener of listeners) listener();
}

export function forceDirection(direction: Direction | null): void {
  forced = direction;
  if (typeof document === "undefined") return;
  applyDocumentLanguage(document.documentElement.lang || "en");
}

/** A number with its unit, which reads left to right in any sentence. */
export function isolateLtr(text: string): string {
  return isRtl() ? `\u2066${text}\u2069` : text;
}

/**
 * Keeps a value like a path or a flag in its own order inside a right to left
 * sentence. Words are left alone.
 */
export function isolateValue(value: string): string {
  if (!isRtl() || !/^[~.\-\\/]|[\\/]/.test(value)) return value;
  return `\u2068${value}\u2069`;
}

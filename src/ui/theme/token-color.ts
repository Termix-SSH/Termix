import { TOKENS_BY_NAME } from "./tokens";

/**
 * A color token's live value, for code that needs a real color string
 * (charts, canvas, alpha suffixes). Falls back to the dark default when no
 * theme is applied yet, as in tests.
 */
export function tokenColor(name: string): string {
  const live =
    typeof document === "undefined"
      ? ""
      : getComputedStyle(document.documentElement)
          .getPropertyValue(`--tmx-${name}`)
          .trim();
  if (live) return live;
  const def = TOKENS_BY_NAME.get(name);
  return def?.kind === "color" ? String(def.dark) : "";
}

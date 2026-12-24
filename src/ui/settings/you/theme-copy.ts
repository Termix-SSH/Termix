/** server-<slug> from a theme name, as the server wants it. */

import type { ThemeDef } from "@/look/theme-registry";
import { type ThemeFile, THEME_FORMAT } from "@/theme/theme-file";

export function serverThemeId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `server-${slug || "theme"}`;
}

/** A new own theme that starts as a copy of another. */
export function copyTheme(source: ThemeDef, name: string): ThemeFile {
  return {
    format: THEME_FORMAT,
    name,
    base: source.mode,
    tokens: { ...source.tokens },
  };
}

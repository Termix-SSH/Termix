import type { TFunction } from "i18next";
import { useMemo } from "react";
import type { LookResponse } from "@/api/look-api";
import { TOKENS_BY_NAME } from "@/theme/tokens";
import type { ThemeBase, ThemeFile } from "@/theme/theme-file";
import { getLookState, useLookState } from "./theme-choice";

/** Follows the OS between Dark and Light. Not a real theme. */
export const SYSTEM_THEME = "system";
/** The user's own theme, made in the theme editor or imported. */
export const OWN_THEME = "own";

export interface ThemeSwatch {
  background: string;
  panel: string;
  text: string;
  accent: string;
}

export interface ThemeDef {
  id: string;
  /** An i18n key for the built in themes, the file's own name otherwise. */
  label: string;
  builtin: boolean;
  mode: ThemeBase;
  /** Only the tokens this theme changes from its base. */
  tokens: ThemeFile["tokens"];
  swatch: ThemeSwatch;
}

/** Themes from before 27.1 and the built in one each now shows as. */
export const OLD_THEME_MODES: Readonly<Record<string, ThemeBase>> = {
  dracula: "dark",
  catppuccin: "dark",
  nord: "dark",
  solarized: "dark",
  "tokyo-night": "dark",
  "one-dark": "dark",
  gruvbox: "dark",
  "high-contrast-dark": "dark",
  "high-contrast-light": "light",
  "colorblind-dark": "dark",
  "colorblind-light": "light",
};

function tokenValue(
  base: ThemeBase,
  tokens: ThemeFile["tokens"],
  name: string,
): string {
  const own = tokens[name];
  if (typeof own === "string") return own;
  return String(TOKENS_BY_NAME.get(name)?.[base] ?? "");
}

function swatchFor(base: ThemeBase, tokens: ThemeFile["tokens"]): ThemeSwatch {
  return {
    background: tokenValue(base, tokens, "content"),
    panel: tokenValue(base, tokens, "frame"),
    text: tokenValue(base, tokens, "fg"),
    accent: tokenValue(base, tokens, "accent"),
  };
}

function builtin(id: ThemeBase): ThemeDef {
  return {
    id,
    label: `looks.theme.${id}`,
    builtin: true,
    mode: id,
    tokens: {},
    swatch: swatchFor(id, {}),
  };
}

/** The only two built in themes. Their values are the token defaults. */
export const BUILTIN_THEMES: readonly ThemeDef[] = [
  builtin("dark"),
  builtin("light"),
];

function fromFile(id: string, theme: ThemeFile): ThemeDef {
  return {
    id,
    label: theme.name,
    builtin: false,
    mode: theme.base,
    tokens: theme.tokens,
    swatch: swatchFor(theme.base, theme.tokens),
  };
}

/** Built in themes, then the user's own, then the ones an admin added. */
export function listThemes(look: LookResponse | null): ThemeDef[] {
  const out = [...BUILTIN_THEMES];
  if (look?.own) out.push(fromFile(OWN_THEME, look.own));
  for (const entry of look?.themes ?? [])
    out.push(fromFile(entry.id, entry.theme));
  return out;
}

export function useThemes(): ThemeDef[] {
  const look = useLookState().response;
  return useMemo(() => listThemes(look), [look]);
}

export function getTheme(
  id: string,
  look: LookResponse | null = getLookState().response,
): ThemeDef | undefined {
  return listThemes(look).find((theme) => theme.id === id);
}

function systemMode(): ThemeBase {
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * The theme to show for a saved id: itself, the built in one an old theme
 * became, or System when it is gone (an admin removed it).
 */
export function effectiveThemeId(
  id: string,
  look: LookResponse | null = getLookState().response,
): string {
  if (id === SYSTEM_THEME) return id;
  const old = OLD_THEME_MODES[id];
  if (old) return old;
  return getTheme(id, look) ? id : SYSTEM_THEME;
}

/** The theme drawn for an id, with System settled by the OS. */
export function resolveTheme(
  id: string,
  look: LookResponse | null = getLookState().response,
): ThemeDef {
  const shown = effectiveThemeId(id, look);
  const theme = shown === SYSTEM_THEME ? undefined : getTheme(shown, look);
  return theme ?? builtin(systemMode());
}

/** The light or dark mode a theme id stands for. */
export function themeMode(id: string): ThemeBase {
  return resolveTheme(id).mode;
}

export function themeLabel(theme: ThemeDef, t: TFunction): string {
  return theme.builtin ? t(theme.label) : theme.label;
}

import type { TFunction } from "i18next";
import { useMemo } from "react";
import type { LookResponse } from "@/api/look-api";
import { TOKENS_BY_NAME } from "@/theme/tokens";
import type { ThemeBase, ThemeFile } from "@/theme/theme-file";
import { THEME_PRESETS } from "@/theme/presets";
import { getLookState, useLookState } from "./theme-choice";

/** Follows the OS between Dark and Light. Not a real theme. */
export const SYSTEM_THEME = "system";
/** The user's own theme, made in the theme editor or imported. */
export const OWN_THEME = "own";
/** The community theme last applied from the registry. */
export const COMMUNITY_THEME = "community";

interface ThemeSwatch {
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
  /** The terminal scheme a preset brings; the Termix terminal theme follows it. */
  terminal?: string;
}

function tokenValue(
  base: ThemeBase,
  tokens: ThemeFile["tokens"],
  name: string,
): string {
  const own = tokens[name];
  if (typeof own === "string") return own;
  return String(TOKENS_BY_NAME.get(name)?.[base] ?? "");
}

/** A color of a theme, its own or its base's. */
export function themeColor(theme: ThemeDef, name: string): string {
  return tokenValue(theme.mode, theme.tokens, name).slice(0, 7);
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

/**
 * Dark and Light (the token defaults), then the presets. The 26.12 themes
 * kept their ids, so someone who used Dracula gets Dracula back.
 */
export const BUILTIN_THEMES: readonly ThemeDef[] = [
  builtin("dark"),
  builtin("light"),
  ...THEME_PRESETS.map(({ id, theme, terminal }) => ({
    id,
    label: `looks.theme.${id}`,
    builtin: true,
    mode: theme.base,
    tokens: theme.tokens,
    swatch: swatchFor(theme.base, theme.tokens),
    terminal,
  })),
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

/** Built in themes, then the user's own and community, then shared ones. */
export function listThemes(look: LookResponse | null): ThemeDef[] {
  const out = [...BUILTIN_THEMES];
  if (look?.own) out.push(fromFile(OWN_THEME, look.own));
  if (look?.community)
    out.push(fromFile(COMMUNITY_THEME, look.community.theme));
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

/** The theme to show for a saved id, or System when it is gone. */
export function effectiveThemeId(
  id: string,
  look: LookResponse | null = getLookState().response,
): string {
  if (id === SYSTEM_THEME) return id;
  return getTheme(id, look) ? id : SYSTEM_THEME;
}

/**
 * The theme on screen by id, for parts that draw their own colors, like a
 * terminal. System is settled, so it changes when the OS switches.
 */
export function drawnThemeId(shown: {
  theme: string;
  mode: ThemeBase;
}): string {
  return shown.theme === SYSTEM_THEME ? shown.mode : shown.theme;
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

const ACCESS_THEMES = /^(high-contrast|colorblind)-/;

/** The headings of the theme lists, in order. */
const THEME_GROUPS = [
  "groupDark",
  "groupLight",
  "groupAccess",
  "groupYours",
  "groupCommunity",
  "groupShared",
] as const;

function groupOf(theme: ThemeDef): (typeof THEME_GROUPS)[number] {
  if (theme.id === OWN_THEME) return "groupYours";
  if (theme.id === COMMUNITY_THEME) return "groupCommunity";
  if (!theme.builtin) return "groupShared";
  if (ACCESS_THEMES.test(theme.id)) return "groupAccess";
  return theme.mode === "dark" ? "groupDark" : "groupLight";
}

/** The themes under their headings, for every list to pick one from. */
export function groupThemes(
  themes: readonly ThemeDef[],
  t: TFunction,
): { label: string; themes: ThemeDef[] }[] {
  return THEME_GROUPS.map((group) => ({
    label: t(`settings.look.${group}`),
    themes: themes.filter((theme) => groupOf(theme) === group),
  })).filter((group) => group.themes.length > 0);
}

export function themeLabel(theme: ThemeDef, t: TFunction): string {
  return theme.builtin ? t(theme.label) : theme.label;
}

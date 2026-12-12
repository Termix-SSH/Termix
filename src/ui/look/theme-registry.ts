import { useSyncExternalStore } from "react";
import type { TFunction } from "i18next";

/** Follows the OS between the light and dark theme. Not a real theme. */
export const SYSTEM_THEME = "system";

export interface ThemeSwatch {
  background: string;
  panel: string;
  text: string;
}

export interface ThemeDef {
  /** Also the class put on <html> while the theme is active. */
  id: string;
  /** i18n key in core's strings. */
  label: string;
  mode: "light" | "dark";
  swatch: ThemeSwatch;
}

/**
 * Every theme Termix has. Their tokens are in look/themes, loaded with the
 * app, so a theme shows on first paint.
 */
export const BUILTIN_THEMES: readonly ThemeDef[] = [
  {
    id: "light",
    label: "features.classic-themes.theme.light",
    mode: "light",
    swatch: { background: "#ffffff", panel: "#eef0f3", text: "#1f2937" },
  },
  {
    id: "dark",
    label: "features.classic-themes.theme.dark",
    mode: "dark",
    swatch: { background: "#1a1c22", panel: "#25272e", text: "#e5e7eb" },
  },
  {
    id: "dracula",
    label: "features.classic-themes.theme.dracula",
    mode: "dark",
    swatch: { background: "#282a36", panel: "#44475a", text: "#f8f8f2" },
  },
  {
    id: "catppuccin",
    label: "features.classic-themes.theme.catppuccin",
    mode: "dark",
    swatch: { background: "#1e1e2e", panel: "#313244", text: "#cdd6f4" },
  },
  {
    id: "nord",
    label: "features.classic-themes.theme.nord",
    mode: "dark",
    swatch: { background: "#2e3440", panel: "#3b4252", text: "#eceff4" },
  },
  {
    id: "solarized",
    label: "features.classic-themes.theme.solarized",
    mode: "dark",
    swatch: { background: "#002b36", panel: "#073642", text: "#93a1a1" },
  },
  {
    id: "tokyo-night",
    label: "features.classic-themes.theme.tokyoNight",
    mode: "dark",
    swatch: { background: "#1a1b26", panel: "#24283b", text: "#c0caf5" },
  },
  {
    id: "one-dark",
    label: "features.classic-themes.theme.oneDark",
    mode: "dark",
    swatch: { background: "#282c34", panel: "#21252b", text: "#abb2bf" },
  },
  {
    id: "gruvbox",
    label: "features.classic-themes.theme.gruvbox",
    mode: "dark",
    swatch: { background: "#282828", panel: "#3c3836", text: "#ebdbb2" },
  },
  {
    id: "high-contrast-dark",
    label: "features.classic-themes.theme.highContrastDark",
    mode: "dark",
    swatch: { background: "#000000", panel: "#1f1f1f", text: "#ffffff" },
  },
  {
    id: "high-contrast-light",
    label: "features.classic-themes.theme.highContrastLight",
    mode: "light",
    swatch: { background: "#ffffff", panel: "#ededed", text: "#000000" },
  },
  {
    id: "colorblind-dark",
    label: "features.classic-themes.theme.colorblindDark",
    mode: "dark",
    swatch: { background: "#1a1c22", panel: "#56b4e9", text: "#e69f00" },
  },
  {
    id: "colorblind-light",
    label: "features.classic-themes.theme.colorblindLight",
    mode: "light",
    swatch: { background: "#ffffff", panel: "#0072b2", text: "#b83c00" },
  },
];

const byId = new Map(BUILTIN_THEMES.map((theme) => [theme.id, theme]));
const list = [...BUILTIN_THEMES];

export function listThemes(): ThemeDef[] {
  return list;
}

export function getTheme(id: string): ThemeDef | undefined {
  return byId.get(id);
}

function subscribeThemes(): () => void {
  return () => undefined;
}

export function useThemes(): ThemeDef[] {
  return useSyncExternalStore(subscribeThemes, listThemes, listThemes);
}

/** The light or dark mode a theme id stands for, following the OS for system. */
export function themeMode(id: string): "light" | "dark" {
  const theme = getTheme(id);
  if (theme) return theme.mode;
  return typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * The theme to show for a saved id: itself, or System when it is not one of
 * ours (a theme plugin that no longer loads).
 */
export function effectiveThemeId(id: string): string {
  return getTheme(id) ? id : SYSTEM_THEME;
}

export function themeLabel(theme: ThemeDef, t: TFunction): string {
  return t(theme.label);
}

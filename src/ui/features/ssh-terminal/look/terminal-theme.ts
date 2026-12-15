import { TOKENS_BY_NAME } from "@/theme/tokens";
import { TERMINAL_THEMES, type TerminalTheme } from "./terminal-themes";
import type { TerminalThemeColors } from "../../../../types/ssh-terminal/terminal-settings";

// Background/foreground per UI theme for "Termix Default" - must match index.css
const TERMIX_DEFAULT_COLORS: Record<
  string,
  { background: string; foreground: string }
> = {
  dark: {
    background: String(TOKENS_BY_NAME.get("content")!.dark),
    foreground: String(TOKENS_BY_NAME.get("fg")!.dark),
  },
  light: {
    background: String(TOKENS_BY_NAME.get("content")!.light),
    foreground: String(TOKENS_BY_NAME.get("fg")!.light),
  },
  dracula: { background: "#282a36", foreground: "#f8f8f2" },
  catppuccin: { background: "#1e1e2e", foreground: "#cdd6f4" },
  nord: { background: "#2e3440", foreground: "#eceff4" },
  solarized: { background: "#002b36", foreground: "#839496" },
  "tokyo-night": { background: "#1a1b26", foreground: "#a9b1d6" },
  "one-dark": { background: "#282c34", foreground: "#abb2bf" },
  gruvbox: { background: "#282828", foreground: "#ebdbb2" },
};

export function resolveTermixThemeColors(
  activeTheme: string,
  appTheme: string,
  customThemeColors?: TerminalThemeColors | null,
): TerminalTheme["colors"] {
  if (activeTheme === "custom") {
    if (customThemeColors) {
      return customThemeColors;
    }
    return TERMINAL_THEMES.termixDark.colors;
  }
  if (activeTheme !== "termix") {
    return (
      TERMINAL_THEMES[activeTheme]?.colors || TERMINAL_THEMES.termixDark.colors
    );
  }
  let resolvedUiTheme = appTheme;
  if (appTheme === "system") {
    resolvedUiTheme = window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  const uiColors =
    TERMIX_DEFAULT_COLORS[resolvedUiTheme] ?? TERMIX_DEFAULT_COLORS.dark;
  const base =
    resolvedUiTheme === "light"
      ? TERMINAL_THEMES.termixLight.colors
      : TERMINAL_THEMES.termixDark.colors;
  return {
    ...base,
    background: uiColors.background,
    foreground: uiColors.foreground,
    cursor: uiColors.foreground,
    cursorAccent: uiColors.background,
  };
}

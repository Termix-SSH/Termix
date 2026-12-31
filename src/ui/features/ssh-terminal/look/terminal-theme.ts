import { resolveTheme } from "@/look/theme-registry";
import { TOKENS_BY_NAME } from "@/theme/tokens";
import { TERMINAL_THEMES, type TerminalTheme } from "./terminal-themes";
import type { TerminalThemeColors } from "../../../../types/ssh-terminal/terminal-settings";

/** The app theme's own colors, for the terminal theme that follows it. */
function appColors(appTheme: string): {
  palette: TerminalTheme["colors"];
  background: string;
  foreground: string;
} {
  const theme = resolveTheme(appTheme);
  const pick = (name: string) => {
    const own = theme.tokens[name];
    return typeof own === "string"
      ? own.slice(0, 7)
      : String(TOKENS_BY_NAME.get(name)![theme.mode]);
  };
  const fallback =
    theme.mode === "light"
      ? TERMINAL_THEMES.termixLight
      : TERMINAL_THEMES.termixDark;
  const palette =
    (theme.terminal && TERMINAL_THEMES[theme.terminal]) || fallback;
  return {
    palette: palette.colors,
    background: pick("content"),
    foreground: pick("fg"),
  };
}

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
  // Termix Default follows the app theme, and a preset's own scheme.
  const app = appColors(appTheme);
  return {
    ...app.palette,
    background: app.background,
    foreground: app.foreground,
    cursor: app.foreground,
    cursorAccent: app.background,
  };
}

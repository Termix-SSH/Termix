import { setLigatures } from "../../look/ligatures";
import type { ITerminalOptions, ITheme } from "@xterm/xterm";
import type { TerminalSession } from "./terminal-session";
import type { SessionEnv, TerminalConfig } from "./session-types";
import {
  DEFAULT_TERMINAL_CONFIG,
  TERMINAL_FONTS,
  resolveTerminalFontFamily,
} from "../../look/terminal-themes";
import { resolveTermixThemeColors } from "../../look/terminal-theme";
import {
  ensureTerminalFontsLoaded,
  repaintTerminal,
} from "../../look/terminal-global-styles";
import { fontSizeStorageKey, readFontSize } from "../font-size-storage";
import { applyTerminalPadding } from "../terminal-padding";
import { markGutter } from "../shell/session-shell";

/** The host's saved theme pick wins over the settings one. */
export function effectiveConfig(
  settings: TerminalConfig,
  hostId: number | undefined,
): TerminalConfig {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(`terminal_theme_host_${hostId}`);
  } catch {
    // Storage off.
  }
  return {
    ...settings,
    theme: saved || settings.theme || DEFAULT_TERMINAL_CONFIG.theme,
  };
}

export function fontSizeKey(s: TerminalSession): string | null {
  const hc = s.props.hostConfig;
  return fontSizeStorageKey(hc.syncId ?? hc.id);
}

/**
 * Ctrl+/- and Ctrl+wheel zoom is saved per host and wins over the set size,
 * until the set size itself changes.
 */
export function readFontSizeOverride(s: TerminalSession): number | null {
  try {
    return readFontSize(localStorage, fontSizeKey(s), s.env.config.fontSize);
  } catch {
    return null;
  }
}

/** Colors from given values, for views that render before the session updates. */
export function themeColorsFor(
  env: Pick<SessionEnv, "config" | "appTheme">,
  previewTheme?: string | null,
) {
  return resolveTermixThemeColors(
    previewTheme || env.config.theme,
    env.appTheme,
    env.config.customThemeColors,
  );
}

export function themeColors(s: TerminalSession) {
  return themeColorsFor(s.env, s.props.previewTheme);
}

function xtermTheme(s: TerminalSession): ITheme {
  const c = themeColors(s);
  return {
    background: s.env.config.backgroundImage ? "transparent" : c.background,
    foreground: c.foreground,
    cursor: c.cursor,
    cursorAccent: c.cursorAccent,
    selectionBackground: c.selectionBackground,
    selectionForeground: c.selectionForeground,
    black: c.black,
    red: c.red,
    green: c.green,
    yellow: c.yellow,
    blue: c.blue,
    magenta: c.magenta,
    cyan: c.cyan,
    white: c.white,
    brightBlack: c.brightBlack,
    brightRed: c.brightRed,
    brightGreen: c.brightGreen,
    brightYellow: c.brightYellow,
    brightBlue: c.brightBlue,
    brightMagenta: c.brightMagenta,
    brightCyan: c.brightCyan,
    brightWhite: c.brightWhite,
  };
}

function reducedMotion(): boolean {
  return !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function sharedOptions(s: TerminalSession): ITerminalOptions {
  const config = s.env.config;
  return {
    // The cursor blink is the one animation left; it stops with reduced motion.
    cursorBlink: config.cursorBlink && !reducedMotion(),
    cursorStyle: config.cursorStyle,
    scrollback: config.scrollback,
    fontSize: s.fontSize,
    fontFamily: resolveTerminalFontFamily(config.fontFamily),
    rightClickSelectsWord: config.rightClickSelectsWord,
    macOptionIsMeta: config.macOptionIsMeta,
    screenReaderMode: s.env.user.screenReaderMode === true,
    fastScrollSensitivity: config.fastScrollSensitivity,
    minimumContrastRatio: config.minimumContrastRatio,
    letterSpacing: config.letterSpacing,
    lineHeight: config.lineHeight,
    theme: xtermTheme(s),
  };
}

/** Options for a new xterm, set before it opens. */
export function initialOptions(s: TerminalSession): ITerminalOptions {
  s.fontSize = readFontSizeOverride(s) ?? s.env.config.fontSize;
  return {
    ...sharedOptions(s),
    allowTransparency: true,
    convertEol: false,
    // Option+drag selects text while an app like mc uses the mouse.
    macOptionClickForcesSelection: true,
    allowProposedApi: true,
  };
}

export function loadFonts(s: TerminalSession): Promise<void> {
  return ensureTerminalFontsLoaded(
    s.env.config.fontFamily || TERMINAL_FONTS[0].value,
  );
}

/** Settings, theme or preview changed: update xterm in place, no flash. */
export function applyTerminalOptions(s: TerminalSession): void {
  const term = s.term;
  if (!term) return;
  void loadFonts(s).then(() => repaintTerminal(term));
  s.fontSize = readFontSizeOverride(s) ?? s.env.config.fontSize;
  const options = sharedOptions(s);
  for (const key of Object.keys(options) as (keyof ITerminalOptions)[]) {
    if (term.options[key] !== options[key]) {
      (term.options as Record<string, unknown>)[key] = options[key];
    }
  }
  setLigatures(term, !!s.env.config.fontLigatures);
  applyTerminalPadding(term, s.env.config.padding, markGutter(s));
  if (s.fitAddon && s.state.isFitted) s.performFit();
  s.hardRefresh();
}

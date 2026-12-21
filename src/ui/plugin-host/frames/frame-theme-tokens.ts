import { TOKENS, tokenVar } from "@/theme/tokens";

/**
 * The colors a plugin frame gets from the shell. Keys are the token names the
 * plugin kit's frozen CSS reads, values are core's token names. When core
 * renames a color, change its value here and frames keep their look.
 */
export const FRAME_THEME_TOKENS: Readonly<Record<string, string>> = {
  background: "content",
  foreground: "fg",
  card: "content",
  "card-foreground": "fg",
  popover: "frame",
  "popover-foreground": "fg",
  primary: "primary",
  "primary-foreground": "primary-fg",
  secondary: "hover",
  "secondary-foreground": "fg",
  muted: "hover",
  "muted-foreground": "fg-dim",
  accent: "hover",
  "accent-foreground": "fg",
  destructive: "error",
  border: "line",
  input: "line",
  ring: "focus",
  "chart-1": "accent",
  "chart-2": "ok",
  "chart-3": "warn",
  "chart-4": "error",
  "chart-5": "link",
  radius: "radius-control",
  surface: "content",
  "surface-dim": "content",
  sidebar: "frame",
  "sidebar-foreground": "fg",
  "sidebar-primary": "accent",
  "sidebar-primary-foreground": "accent-fg",
  "sidebar-accent": "hover",
  "sidebar-accent-foreground": "fg",
  "sidebar-border": "line",
  "sidebar-ring": "focus",
  warning: "warn",
  "terminal-bg": "content",
  "bg-base": "content",
  "border-base": "line",
  "foreground-secondary": "fg-dim",
  canvas: "content",
  overlay: "overlay",
  "accent-brand": "accent",
  "font-ui": "font-ui",
};

function readRootToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(
    `--${name}`,
  );
}

/**
 * The root style a frame gets: every mapped color as the shell shows it now,
 * every --tmx- token, then the shell's own inline style, which wins where
 * both set a name.
 */
export function frameThemeStyle(
  style: string,
  read: (name: string) => string = readRootToken,
): string {
  const parts: string[] = [];
  for (const [kit, core] of Object.entries(FRAME_THEME_TOKENS)) {
    const value = read(tokenVar(core).slice(2)).trim();
    // A plain value only, never one that could end the declaration.
    if (value && !/[;{}]/.test(value)) parts.push(`--${kit}: ${value};`);
  }
  for (const def of TOKENS) {
    const name = tokenVar(def.name).slice(2);
    const value = read(name).trim();
    if (value && !/[;{}]/.test(value)) parts.push(`--${name}: ${value};`);
  }
  const own = style.trim();
  if (own) parts.push(own.endsWith(";") ? own : `${own};`);
  return parts.join(" ");
}

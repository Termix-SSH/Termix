import { TOKENS, tokenVar } from "@/theme/tokens";

/**
 * The colors a plugin frame gets from the shell. Keys are the token names the
 * plugin kit's frozen CSS reads, values are core's token names. When core
 * renames a color, change its value here and frames keep their look.
 */
export const FRAME_THEME_TOKENS: Readonly<Record<string, string>> = {
  "accent-brand": "accent-brand",
  background: "background",
  foreground: "foreground",
  card: "card",
  "card-foreground": "card-foreground",
  popover: "popover",
  "popover-foreground": "popover-foreground",
  primary: "primary",
  "primary-foreground": "primary-foreground",
  secondary: "secondary",
  "secondary-foreground": "secondary-foreground",
  muted: "muted",
  "muted-foreground": "muted-foreground",
  accent: "accent",
  "accent-foreground": "accent-foreground",
  destructive: "destructive",
  border: "border",
  input: "input",
  ring: "ring",
  "chart-1": "chart-1",
  "chart-2": "chart-2",
  "chart-3": "chart-3",
  "chart-4": "chart-4",
  "chart-5": "chart-5",
  surface: "surface",
  "surface-dim": "surface-dim",
  sidebar: "sidebar",
  "sidebar-foreground": "sidebar-foreground",
  "sidebar-primary": "sidebar-primary",
  "sidebar-primary-foreground": "sidebar-primary-foreground",
  "sidebar-accent": "sidebar-accent",
  "sidebar-accent-foreground": "sidebar-accent-foreground",
  "sidebar-border": "sidebar-border",
  "sidebar-ring": "sidebar-ring",
  warning: "warning",
  "terminal-bg": "terminal-bg",
  "bg-base": "bg-base",
  "border-base": "border-base",
  "foreground-secondary": "foreground-secondary",
  canvas: "canvas",
  overlay: "overlay",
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
    const value = read(core).trim();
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

import { cleanTokens, resolveTokens, type ThemeBase } from "./theme-file";
import {
  TOKENS,
  tokenCss,
  tokenVar,
  type Density,
  type TokenValue,
} from "./tokens";

/** What a theme draws: its base, density and the tokens it changes. */
export interface AppliedLook {
  base: ThemeBase;
  density: Density;
  tokens: Readonly<Record<string, TokenValue>>;
}

const CACHE_KEY = "termix-look";

/** Classes the themes before 27.1 put on <html>. */
const OLD_THEME_CLASSES = [
  "dracula",
  "catppuccin",
  "nord",
  "solarized",
  "tokyo-night",
  "one-dark",
  "gruvbox",
  "high-contrast-dark",
  "high-contrast-light",
  "colorblind-dark",
  "colorblind-light",
];

/**
 * The inline variables a look needs on top of tokens.css: only where the
 * resolved value differs from the base default.
 */
export function lookVariables(look: AppliedLook): Record<string, string> {
  const resolved = resolveTokens(look.base, look.density, look.tokens);
  const out: Record<string, string> = {};
  for (const def of TOKENS) {
    const value = resolved[def.name];
    if (value === undefined || value === def[look.base]) continue;
    out[tokenVar(def.name)] = tokenCss(def, value);
  }
  return out;
}

/**
 * Draws a look at once: the dark or light class on <html> and the changed
 * tokens as inline variables. Variables an earlier look set are removed.
 */
export function applyLook(
  look: AppliedLook,
  root: HTMLElement = document.documentElement,
): void {
  const vars = lookVariables(look);
  for (const def of TOKENS) {
    const name = tokenVar(def.name);
    if (!(name in vars)) root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }
  const other = look.base === "dark" ? "light" : "dark";
  root.classList.remove(other, ...OLD_THEME_CLASSES);
  root.classList.add(look.base);
  root.style.colorScheme = look.base;
  root.dataset.density = look.density;
}

/** Kept so the next load paints the right look before the server answers. */
export function cacheLook(look: AppliedLook): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(look));
  } catch {
    // Storage full or blocked: the next load just paints the default first.
  }
}

export function readCachedLook(): AppliedLook | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AppliedLook>;
    if (parsed.base !== "dark" && parsed.base !== "light") return null;
    return {
      base: parsed.base,
      density:
        parsed.density === "compact" || parsed.density === "roomy"
          ? parsed.density
          : "normal",
      tokens: cleanTokens(parsed.tokens).tokens,
    };
  } catch {
    return null;
  }
}

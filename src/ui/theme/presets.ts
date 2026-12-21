/**
 * The built in theme presets: the 26.12 themes on the new tokens. Each one
 * is a plain theme file over Dark or Light, read the same way as a file
 * someone imports, and must pass the contrast check (presets.test.ts).
 */
import { parseThemeFile, type ThemeFile } from "./theme-file";
import catppuccin from "./presets/catppuccin.json";
import colorblindDark from "./presets/colorblind-dark.json";
import colorblindLight from "./presets/colorblind-light.json";
import dracula from "./presets/dracula.json";
import gruvbox from "./presets/gruvbox.json";
import highContrastDark from "./presets/high-contrast-dark.json";
import highContrastLight from "./presets/high-contrast-light.json";
import nord from "./presets/nord.json";
import oneDark from "./presets/one-dark.json";
import originalDark from "./presets/original-dark.json";
import originalLight from "./presets/original-light.json";
import solarized from "./presets/solarized.json";
import tokyoNight from "./presets/tokyo-night.json";

export interface ThemePreset {
  /** The id saved as the user's theme. Same as the 26.12 theme ids. */
  id: string;
  theme: ThemeFile;
  /** The terminal color scheme the Termix terminal theme follows. */
  terminal: string;
}

function preset(id: string, file: unknown, terminal: string): ThemePreset {
  const parsed = parseThemeFile(file);
  if (parsed.ok === false) throw new Error(`${id}.json: ${parsed.error}`);
  return { id, theme: parsed.theme, terminal };
}

export const THEME_PRESETS: readonly ThemePreset[] = [
  preset("catppuccin", catppuccin, "catppuccinMocha"),
  preset("dracula", dracula, "dracula"),
  preset("gruvbox", gruvbox, "gruvboxDark"),
  preset("nord", nord, "nord"),
  preset("one-dark", oneDark, "oneDark"),
  preset("solarized", solarized, "solarizedDark"),
  preset("tokyo-night", tokyoNight, "tokyoNight"),
  preset("high-contrast-dark", highContrastDark, "termixDark"),
  preset("high-contrast-light", highContrastLight, "termixLight"),
  preset("colorblind-dark", colorblindDark, "termixDark"),
  preset("colorblind-light", colorblindLight, "termixLight"),
  preset("original-dark", originalDark, "termixDark"),
  preset("original-light", originalLight, "termixLight"),
];

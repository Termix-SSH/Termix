/**
 * The built in theme presets: dark ones, light ones, then high contrast and
 * colorblind. Each one is a plain theme file over Dark or Light, read the same
 * way as a file someone imports, and must pass the contrast check
 * (presets.test.ts). Ids are saved, so never rename or remove one.
 */
import { parseThemeFile, type ThemeFile } from "./theme-file";
import ayuDark from "./presets/ayu-dark.json";
import black from "./presets/black.json";
import catppuccinLatte from "./presets/catppuccin-latte.json";
import catppuccin from "./presets/catppuccin.json";
import colorblindDark from "./presets/colorblind-dark.json";
import colorblindLight from "./presets/colorblind-light.json";
import dracula from "./presets/dracula.json";
import everforest from "./presets/everforest.json";
import githubDark from "./presets/github-dark.json";
import githubLight from "./presets/github-light.json";
import gruvboxLight from "./presets/gruvbox-light.json";
import gruvbox from "./presets/gruvbox.json";
import highContrastDark from "./presets/high-contrast-dark.json";
import highContrastLight from "./presets/high-contrast-light.json";
import kanagawa from "./presets/kanagawa.json";
import midnight from "./presets/midnight.json";
import monokai from "./presets/monokai.json";
import nightOwl from "./presets/night-owl.json";
import nord from "./presets/nord.json";
import oneDark from "./presets/one-dark.json";
import oneLight from "./presets/one-light.json";
import originalDark from "./presets/original-dark.json";
import originalLight from "./presets/original-light.json";
import rosePineDawn from "./presets/rose-pine-dawn.json";
import rosePine from "./presets/rose-pine.json";
import solarizedLight from "./presets/solarized-light.json";
import solarized from "./presets/solarized.json";
import synthwave from "./presets/synthwave.json";
import tokyoNight from "./presets/tokyo-night.json";

export interface ThemePreset {
  /** The id saved as the user's theme. The older ones are the 26.12 ids. */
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
  preset("midnight", midnight, "termixDark"),
  preset("black", black, "termixDark"),
  preset("ayu-dark", ayuDark, "ayuDark"),
  preset("catppuccin", catppuccin, "catppuccinMocha"),
  preset("dracula", dracula, "dracula"),
  preset("everforest", everforest, "everforest"),
  preset("github-dark", githubDark, "githubDark"),
  preset("gruvbox", gruvbox, "gruvboxDark"),
  preset("kanagawa", kanagawa, "kanagawa"),
  preset("monokai", monokai, "monokai"),
  preset("night-owl", nightOwl, "nightOwl"),
  preset("nord", nord, "nord"),
  preset("one-dark", oneDark, "oneDark"),
  preset("rose-pine", rosePine, "rosePine"),
  preset("solarized", solarized, "solarizedDark"),
  preset("synthwave", synthwave, "synthwave84"),
  preset("tokyo-night", tokyoNight, "tokyoNight"),
  preset("original-dark", originalDark, "termixDark"),
  preset("catppuccin-latte", catppuccinLatte, "catppuccinLatte"),
  preset("github-light", githubLight, "githubLight"),
  preset("gruvbox-light", gruvboxLight, "gruvboxLight"),
  preset("one-light", oneLight, "oneLight"),
  preset("rose-pine-dawn", rosePineDawn, "rosePineDawn"),
  preset("solarized-light", solarizedLight, "solarizedLight"),
  preset("original-light", originalLight, "termixLight"),
  preset("high-contrast-dark", highContrastDark, "termixDark"),
  preset("high-contrast-light", highContrastLight, "termixLight"),
  preset("colorblind-dark", colorblindDark, "termixDark"),
  preset("colorblind-light", colorblindLight, "termixLight"),
];

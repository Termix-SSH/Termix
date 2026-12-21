import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import { THEME_PRESETS } from "@/theme/presets";
import { lowContrastPairs } from "@/theme/contrast";
import { resolveTokens } from "@/theme/theme-file";
import { TERMINAL_THEMES } from "@/features/ssh-terminal/look/terminal-themes";

const OLD_THEMES = [
  "catppuccin",
  "colorblind-dark",
  "colorblind-light",
  "dracula",
  "gruvbox",
  "high-contrast-dark",
  "high-contrast-light",
  "nord",
  "one-dark",
  "solarized",
  "tokyo-night",
  "original-dark",
  "original-light",
];

describe("theme presets", () => {
  it("brings back every old theme under its old id", () => {
    expect(THEME_PRESETS.map((preset) => preset.id).sort()).toEqual(
      [...OLD_THEMES].sort(),
    );
  });

  for (const preset of THEME_PRESETS) {
    describe(preset.id, () => {
      it("loads as a clean theme file with every color it needs", () => {
        expect(preset.theme.format).toBe(1);
        expect(preset.theme.name).toBeTruthy();
        for (const name of ["content", "frame", "field", "group", "fg"]) {
          expect(preset.theme.tokens[name], name).toBeTruthy();
        }
      });

      it("keeps all text readable at every density", () => {
        for (const density of ["compact", "normal", "roomy"] as const) {
          const tokens = resolveTokens(
            preset.theme.base,
            density,
            preset.theme.tokens,
          );
          expect(lowContrastPairs(tokens)).toEqual([]);
        }
      });

      it("has a name and a terminal palette", () => {
        const labels = (en.looks.theme ?? {}) as Record<string, string>;
        expect(labels[preset.id]).toBeTruthy();
        expect(TERMINAL_THEMES[preset.terminal]).toBeTruthy();
      });
    });
  }
});

import { describe, expect, it } from "vitest";
import en from "@/locales/en.json";
import { THEME_PRESETS } from "@/theme/presets";
import { contrastRatio, lowContrastPairs } from "@/theme/contrast";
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
  it("keeps every old theme under its old id", () => {
    const ids = THEME_PRESETS.map((preset) => preset.id);
    expect(ids).toEqual(expect.arrayContaining(OLD_THEMES));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("has a Midnight and a Black darker than Dark", () => {
    const content = (id: string) =>
      String(
        THEME_PRESETS.find((preset) => preset.id === id)?.theme.tokens.content,
      );
    const dark = String(resolveTokens("dark", "normal", {}).content);
    const depth = (color: string) => contrastRatio(color, "#000000");
    expect(depth(content("midnight"))).toBeLessThan(depth(dark));
    expect(content("black")).toBe("#000000");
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

      it("tells its areas apart", () => {
        const { tokens } = preset.theme;
        const areas = ["content", "frame", "field", "group", "hover", "line"];
        const colors = areas.map((name) => tokens[name]);
        expect(new Set(colors).size).toBe(areas.length);
      });

      it("has a name and a terminal palette", () => {
        const labels = (en.looks.theme ?? {}) as Record<string, string>;
        expect(labels[preset.id]).toBeTruthy();
        expect(TERMINAL_THEMES[preset.terminal]).toBeTruthy();
      });
    });
  }
});

import { describe, expect, it } from "vitest";
import { resolveTermixThemeColors } from "../../../../features/ssh-terminal/look/terminal-theme";
import { TERMINAL_THEMES } from "../../../../features/ssh-terminal/look/terminal-themes";

describe("resolveTermixThemeColors", () => {
  it("uses the light selection color with the light UI theme", () => {
    const colors = resolveTermixThemeColors("termix", "light");
    expect(colors.background).toBe("#ffffff");
    expect(colors.selectionBackground).toBe(
      TERMINAL_THEMES.termixLight.colors.selectionBackground,
    );
  });

  it("follows a preset's own terminal colors", () => {
    const colors = resolveTermixThemeColors("termix", "dracula");
    expect(colors.background).toBe("#282a36");
    expect(colors.selectionBackground).toBe(
      TERMINAL_THEMES.dracula.colors.selectionBackground,
    );
    expect(colors.red).toBe(TERMINAL_THEMES.dracula.colors.red);
  });

  it("keeps the dark colors for a preset without its own palette", () => {
    const colors = resolveTermixThemeColors("termix", "high-contrast-dark");
    expect(colors.selectionBackground).toBe(
      TERMINAL_THEMES.termixDark.colors.selectionBackground,
    );
  });

  it("keeps a scheme the user picked over the preset", () => {
    const colors = resolveTermixThemeColors("nord", "dracula");
    expect(colors.background).toBe(TERMINAL_THEMES.nord.colors.background);
  });

  it("keeps every text color readable on the light background", () => {
    const luminance = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((at) => {
        const c = parseInt(hex.slice(at, at + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const colors = TERMINAL_THEMES.termixLight.colors;
    const back = luminance(colors.background);
    for (const text of [colors.white, colors.brightWhite])
      expect((back + 0.05) / (luminance(text) + 0.05)).toBeGreaterThan(4);
    const names = [
      "Red",
      "Green",
      "Yellow",
      "Blue",
      "Magenta",
      "Cyan",
    ] as const;
    for (const name of names) {
      const plain = name.toLowerCase() as Lowercase<typeof name>;
      for (const key of [plain, `bright${name}`] as const)
        expect(
          (back + 0.05) / (luminance(colors[key]) + 0.05),
          key,
        ).toBeGreaterThan(3);
    }
  });
});

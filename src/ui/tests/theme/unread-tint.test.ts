import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { contrastRatio } from "@/theme/contrast";
import { THEME_PRESETS } from "@/theme/presets";
import stress from "@/theme/test-themes/stress.json";
import { resolveTokens } from "@/theme/theme-file";

const css = readFileSync("src/ui/theme.css", "utf8");
const amount =
  Number(
    /--color-unread: color-mix\(in srgb, var\(--tmx-accent\) (\d+)%, transparent\)/.exec(
      css,
    )?.[1],
  ) / 100;

/** What the see-through tint looks like over one background. */
function over(accent: string, under: string): string {
  return `#${[1, 3, 5]
    .map((at) => {
      const [top, base] = [accent, under].map((color) =>
        parseInt(color.slice(at, at + 2), 16),
      );
      return Math.round(top * amount + base * (1 - amount))
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
}

const themes = [
  { id: "dark", base: "dark" as const, tokens: {} },
  { id: "light", base: "light" as const, tokens: {} },
  { id: "stress", base: "dark" as const, tokens: stress.tokens },
  ...THEME_PRESETS.map((preset) => ({
    id: preset.id,
    base: preset.theme.base,
    tokens: preset.theme.tokens,
  })),
];

it("keeps text on an unread row readable in every theme", () => {
  expect(amount).toBeGreaterThan(0);
  const low: string[] = [];
  for (const theme of themes) {
    const tokens = resolveTokens(theme.base, "normal", theme.tokens);
    const color = (name: string) => String(tokens[name]).slice(0, 7);
    for (const under of ["content", "frame"]) {
      const tint = over(color("accent"), color(under));
      expect(tint).not.toBe(color("hover"));
      expect(tint).not.toBe(color("selected"));
      for (const text of ["fg", "fg-dim", "error"]) {
        const ratio = contrastRatio(color(text), tint);
        if (ratio < 4.5)
          low.push(`${theme.id} ${text} on ${under} ${ratio.toFixed(2)}`);
      }
    }
  }
  expect(low).toEqual([]);
});

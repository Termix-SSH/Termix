import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/theme/contrast";
import { THEME_PRESETS } from "@/theme/presets";
import { TAG_COLORS } from "@/theme/tag-colors";
import { resolveTokens } from "@/theme/theme-file";

const toLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toSrgb = (v: number) =>
  v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

function toOklab(hex: string): number[] {
  const [r, g, b] = [1, 3, 5].map((i) =>
    toLinear(parseInt(hex.slice(i, i + 2), 16) / 255),
  );
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, a, b]: number[]): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, toSrgb(v))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** What the browser draws for a tag color's css on these tokens. */
function drawn(css: string, tokens: Record<string, unknown>): string {
  const token = (name: string) => String(tokens[name]).slice(0, 7);
  const plain = /^var\(--tmx-([a-z-]+)\)$/.exec(css);
  if (plain) return token(plain[1]);
  const mix =
    /^color-mix\(in oklab, var\(--tmx-([a-z-]+)\) (\d+)%, var\(--tmx-([a-z-]+)\)\)$/.exec(
      css,
    )!;
  const share = Number(mix[2]) / 100;
  const other = toOklab(token(mix[3]));
  return fromOklab(
    toOklab(token(mix[1])).map((v, i) => v * share + other[i] * (1 - share)),
  );
}

// The mark is an icon, so it needs 3 to 1 on the tree, a tab and the tool row.
describe("tag colors", () => {
  for (const preset of THEME_PRESETS) {
    it(`stand out on ${preset.id}`, () => {
      const tokens = resolveTokens(
        preset.theme.base,
        "normal",
        preset.theme.tokens,
      );
      const faint = TAG_COLORS.flatMap((color) =>
        ["content", "frame", "hover", "selected"]
          .map((bg) => ({
            color: color.id,
            bg,
            ratio: contrastRatio(
              drawn(color.css, tokens),
              String(tokens[bg]).slice(0, 7),
            ),
          }))
          .filter((pair) => pair.ratio < 3),
      );
      expect(faint).toEqual([]);
    });
  }
});

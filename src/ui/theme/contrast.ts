import type { TokenValue } from "./tokens.js";

function channel(value: number): number {
  const v = value / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) =>
    channel(parseInt(h.slice(i, i + 2), 16)),
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of two #rrggbb colors. Alpha is ignored. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Text tokens and the backgrounds they sit on at rest. */
export const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ["fg", "content"],
  ["fg", "frame"],
  ["fg", "hover"],
  ["fg-dim", "content"],
  ["fg-dim", "frame"],
  ["fg-dim", "hover"],
  ["fg", "field"],
  ["fg-dim", "field"],
  ["fg", "group"],
  ["fg-dim", "group"],
  ["link", "group"],
  ["link", "content"],
  ["link", "frame"],
  ["link", "hover"],
  ["link", "selected"],
  ["ok", "content"],
  ["ok", "frame"],
  ["ok", "hover"],
  ["warn", "content"],
  ["warn", "frame"],
  ["warn", "hover"],
  ["error", "content"],
  ["error", "frame"],
  ["error", "hover"],
  ["selected-fg", "selected"],
  ["primary-fg", "primary"],
  ["content", "error"],
];

export const MIN_TEXT_CONTRAST = 4.5;

/** Pairs under 4.5 to 1, for the editor's warning. */
export function lowContrastPairs(
  tokens: Record<string, TokenValue>,
): { fg: string; bg: string; ratio: number }[] {
  const out: { fg: string; bg: string; ratio: number }[] = [];
  for (const [fg, bg] of TEXT_PAIRS) {
    const a = String(tokens[fg] ?? "");
    const b = String(tokens[bg] ?? "");
    if (!/^#[0-9a-f]{6}/i.test(a) || !/^#[0-9a-f]{6}/i.test(b)) continue;
    const ratio = contrastRatio(a.slice(0, 7), b.slice(0, 7));
    if (ratio < MIN_TEXT_CONTRAST) out.push({ fg, bg, ratio });
  }
  return out;
}

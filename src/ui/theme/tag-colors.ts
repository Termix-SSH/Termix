// Colors a host or folder can be marked with. They are saved as plain hex so
// every client can show them, and drawn here from theme tokens so they read
// on every theme.
export const TAG_COLORS = [
  { id: "red", hex: "#ef4444", css: "var(--tmx-error)" },
  {
    id: "orange",
    hex: "#f97316",
    css: "color-mix(in oklab, var(--tmx-error) 45%, var(--tmx-warn))",
  },
  { id: "yellow", hex: "#eab308", css: "var(--tmx-warn)" },
  { id: "green", hex: "#22c55e", css: "var(--tmx-ok)" },
  { id: "blue", hex: "#3b82f6", css: "var(--tmx-link)" },
  {
    id: "purple",
    hex: "#a855f7",
    css: "color-mix(in oklab, var(--tmx-error) 50%, var(--tmx-link))",
  },
  { id: "gray", hex: "#6b7280", css: "var(--tmx-fg-dim)" },
] as const;

export type TagColor = (typeof TAG_COLORS)[number];

/** Where a picked hue ends, in degrees, and the color it counts as. */
const HUES: [number, TagColor["id"]][] = [
  [12, "red"],
  [40, "orange"],
  [70, "yellow"],
  [180, "green"],
  [250, "blue"],
  [340, "purple"],
  [360, "red"],
];

const byId = (id: TagColor["id"]) => TAG_COLORS.find((c) => c.id === id)!;

/** The tag color for a saved hex, the nearest one for a hand picked value. */
export function tagColor(value: string | null | undefined): TagColor | null {
  if (!value) return null;
  const hex = value.toLowerCase();
  const exact = TAG_COLORS.find((c) => c.hex === hex);
  if (exact) return exact;
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(hex);
  if (!match) return null;
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255);
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (chroma < 0.15) return byId("gray");
  const sixth =
    max === r
      ? (g - b) / chroma
      : max === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4;
  const hue = (sixth * 60 + 360) % 360;
  return byId(HUES.find(([end]) => hue <= end)![1]);
}

/** A folder icon keeps a hand picked color, a tag color follows the theme. */
export function folderColor(value: string): string {
  const hex = value.toLowerCase();
  return TAG_COLORS.find((c) => c.hex === hex)?.css ?? value;
}

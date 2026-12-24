/** One spacing rhythm for every panel and tab. */

import type React from "react";
import type { GridSize } from "@/components/panel-layout";

export const PANEL = {
  body: "p-3",
  section: "flex flex-col gap-3 py-3",
  gap: "gap-2",
  band: "px-3 py-2",
  cardHead: "px-3 py-2",
  header: "h-action-row pointer-coarse:h-touch",
} as const;
export const GRID_SIZES: readonly GridSize[] = [
  "auto",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
];
// Sized off the pane's own width, not the window. Cards keep a min width,
// so narrow panes drop columns on their own.

export function gridSizeStyle(
  size: GridSize,
  minCardWidth = 320,
  gap = "var(--tmx-space-2)",
): React.CSSProperties {
  if (size === "auto") {
    return {
      gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minCardWidth}px), 1fr))`,
    };
  }
  const n = Number(size);
  return {
    gridTemplateColumns: `repeat(auto-fill, minmax(max(min(100%, var(--tmx-list)), calc((100% - ${n - 1} * ${gap}) / ${n} - var(--tmx-line-width) / 2)), 1fr))`,
  };
}

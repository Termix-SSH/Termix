import {
  arrangeButtons,
  readButtonLayout,
  type ButtonLayout,
} from "@/lib/button-layout";
import { KEY_ITEM_IDS } from "./toolbar-items.ts";

export type ToolbarPosition = "top" | "bottom";
export type ToolbarLabels = "labeled" | "icons";

export interface ToolbarSettings {
  position: ToolbarPosition;
  labels: ToolbarLabels;
  buttons: ButtonLayout;
}

export const DEFAULT_TOOLBAR_SETTINGS: ToolbarSettings = {
  position: "top",
  labels: "labeled",
  buttons: { order: [], hidden: [...KEY_ITEM_IDS] },
};

/** The toolbar's host settings, from this plugin's own host values. */
export function readToolbarValues(
  values: Record<string, unknown>,
): ToolbarSettings {
  return {
    position: values.toolbarPosition === "bottom" ? "bottom" : "top",
    labels: values.toolbarLabels === "icons" ? "icons" : "labeled",
    buttons: readButtonLayout(values.toolbarButtons, KEY_ITEM_IDS),
  };
}

export function visibleButtons<T extends { id: string }>(
  available: T[],
  layout: ButtonLayout,
): T[] {
  const hidden = new Set(layout.hidden);
  return arrangeButtons(available, layout).filter(
    (item) => !hidden.has(item.id),
  );
}

/**
 * How many buttons fit in the space left, given each button's width. The
 * overflow menu's width is only reserved when something spills into it.
 */
export function countFittingButtons(
  widths: number[],
  available: number,
  overflowWidth: number,
  gap = 0,
): number {
  // The row puts a gap between items, the measured widths do not include it.
  const total =
    widths.reduce((sum, width) => sum + width, 0) +
    gap * Math.max(0, widths.length - 1);
  if (total <= available) return widths.length;
  let used = overflowWidth;
  let count = 0;
  for (const width of widths) {
    if (used + width + gap > available) break;
    used += width + gap;
    count += 1;
  }
  return count;
}

import { useLayoutEffect, useRef, useState } from "react";
import type { ToolbarItemInfo } from "./toolbar-items.ts";
import {
  countFittingButtons,
  type ToolbarSettings,
} from "./toolbar-settings.ts";

/**
 * Which items stay on the bar and whether their labels fit, measured from two
 * hidden rows. `changes` is anything else that alters a button's width.
 */
export function useToolbarFit(
  items: ToolbarItemInfo[],
  labels: ToolbarSettings["labels"],
  changes: string,
) {
  const rowRef = useRef<HTMLDivElement>(null);
  const labeledRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  // A null fit keeps every item.
  const [layout, setLayout] = useState<{
    labeled: boolean;
    fit: number | null;
  }>(() => ({ labeled: labels === "labeled", fit: null }));

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    let frame: number | null = null;
    const measure = () => {
      frame = null;
      const available = row.getBoundingClientRect().width;
      if (available <= 0) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const widths = (measured: HTMLDivElement | null) =>
        Array.from(measured?.children ?? []).map(
          (child) => child.getBoundingClientRect().width,
        );
      const labeled = widths(labeledRef.current);
      const icons = widths(iconRef.current);
      // The last measured child is the More button.
      const overflowWidth = icons.pop() ?? 0;
      labeled.pop();
      const labeledTotal =
        labeled.reduce((sum, width) => sum + width, 0) +
        gap * Math.max(0, labeled.length - 1);
      const fit = countFittingButtons(icons, available, overflowWidth, gap);
      const next =
        labels === "labeled" && labeledTotal <= available
          ? { labeled: true, fit: null }
          : { labeled: false, fit: fit >= icons.length ? null : fit };
      setLayout((current) =>
        current.labeled === next.labeled && current.fit === next.fit
          ? current
          : next,
      );
    };
    const schedule = () => {
      if (frame == null) frame = window.requestAnimationFrame(measure);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(schedule);
    observer?.observe(row);
    return () => {
      if (frame != null) window.cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [items, labels, changes]);

  const fit = layout.fit ?? items.length;
  const shown = items.slice(0, fit);
  const overflow = items.slice(fit);
  // The phone keyboard has to stay on the bar: opening it from the More
  // menu moves focus to the menu and the phone hides its keyboard again.
  const keyboardAt = overflow.findIndex((item) => item.id === "softKeyboard");
  if (keyboardAt >= 0) {
    const [keyboard] = overflow.splice(keyboardAt, 1);
    const last = shown.pop();
    if (last) overflow.unshift(last);
    shown.push(keyboard);
  }

  return {
    rowRef,
    labeledRef,
    iconRef,
    labeled: layout.labeled,
    shown,
    overflow,
  };
}

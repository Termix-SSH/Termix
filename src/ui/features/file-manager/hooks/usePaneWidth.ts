import { useCallback, useRef, useState } from "react";
import type React from "react";

interface UsePaneWidthOptions {
  /** localStorage key the width is remembered under. */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  /**
   * Upper bound as a fraction of the containing row's width (measured at
   * drag start from `containerRef`), so a pane can never swallow the layout.
   */
  maxFraction?: number;
  containerRef?: React.RefObject<HTMLElement | null>;
}

function readStoredWidth(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
): number {
  try {
    const saved = Number(localStorage.getItem(storageKey));
    return Number.isFinite(saved) && saved >= minWidth ? saved : defaultWidth;
  } catch {
    return defaultWidth;
  }
}

export function usePaneWidth({
  storageKey,
  defaultWidth,
  minWidth,
  maxFraction = 0.65,
  containerRef,
}: UsePaneWidthOptions) {
  const [width, setWidth] = useState<number>(() =>
    readStoredWidth(storageKey, defaultWidth, minWidth),
  );
  const widthRef = useRef(width);
  widthRef.current = width;

  const persist = useCallback(
    (value: number) => {
      try {
        localStorage.setItem(storageKey, String(value));
      } catch {
        // storage unavailable
      }
    },
    [storageKey],
  );

  const resize = (delta: number) => {
    const rowWidth = containerRef?.current?.getBoundingClientRect().width;
    const max = rowWidth ? rowWidth * maxFraction : Infinity;
    widthRef.current = Math.round(
      Math.max(minWidth, Math.min(max, widthRef.current + delta)),
    );
    setWidth(widthRef.current);
  };
  const finishResize = () => persist(widthRef.current);

  const resetWidth = useCallback(() => {
    setWidth(defaultWidth);
    persist(defaultWidth);
  }, [defaultWidth, persist]);

  return { width, resize, finishResize, resetWidth };
}

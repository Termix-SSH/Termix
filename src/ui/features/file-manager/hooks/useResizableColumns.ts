import { inlineSign } from "@/i18n/direction";
import { saveLocalJson } from "@/lib/local-storage";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type React from "react";

export interface ResizableColumnSpec {
  /** Stable key, also used for persistence. */
  key: string;
  /** i18n key for the column's label (used by the show/hide menu). */
  labelKey: string;
  defaultWidth: number;
  minWidth?: number;
  maxWidth?: number;
}

interface UseResizableColumnsOptions {
  /** localStorage key; widths are remembered per pane. */
  storageKey: string;
  /**
   * Columns, in visual order, that follow the file name. Saved widths are
   * preferred maxima; metadata shrinks first when the pane is narrow.
   */
  columns: ResizableColumnSpec[];
}

const DEFAULT_MIN = 48;
const DEFAULT_MAX = 600;

function readStoredWidths(
  storageKey: string,
  columns: ResizableColumnSpec[],
): Record<string, number> {
  const widths: Record<string, number> = {};
  for (const column of columns) widths[column.key] = column.defaultWidth;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return widths;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const column of columns) {
      const value = parsed?.[column.key];
      if (typeof value === "number" && Number.isFinite(value)) {
        widths[column.key] = clamp(value, column);
      }
    }
  } catch {
    // storage unavailable or corrupt: fall back to defaults
  }
  return widths;
}

function readHiddenKeys(
  storageKey: string,
  columns: ResizableColumnSpec[],
): Set<string> {
  try {
    const raw = localStorage.getItem(`${storageKey}:hidden`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const known = new Set(columns.map((c) => c.key));
    return new Set(
      parsed.filter((k): k is string => typeof k === "string" && known.has(k)),
    );
  } catch {
    return new Set();
  }
}

function clamp(value: number, column: ResizableColumnSpec): number {
  const min = column.minWidth ?? DEFAULT_MIN;
  const max = column.maxWidth ?? DEFAULT_MAX;
  return Math.round(Math.min(max, Math.max(min, value)));
}

/**
 * Column widths for a list view whose first column is flexible and whose
 * remaining columns are user-resizable by dragging the boundary at
 * the left edge of each header cell. Double-clicking a handle resets that
 * column to its default. Widths persist in localStorage.
 */
export function useResizableColumns({
  storageKey,
  columns,
}: UseResizableColumnsOptions) {
  const [widths, setWidths] = useState<Record<string, number>>(() =>
    readStoredWidths(storageKey, columns),
  );
  const [hiddenKeys, setHiddenKeys] = useState<Set<string>>(() =>
    readHiddenKeys(storageKey, columns),
  );
  const [resizingKey, setResizingKey] = useState<string | null>(null);
  const widthsRef = useRef(widths);
  widthsRef.current = widths;

  // Re-read if the pane is re-keyed (e.g. a different storage key).
  useEffect(() => {
    setWidths(readStoredWidths(storageKey, columns));
    setHiddenKeys(readHiddenKeys(storageKey, columns));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- columns is a new array every render, only the storage key matters
  }, [storageKey]);

  const isVisible = useCallback(
    (key: string) => !hiddenKeys.has(key),
    [hiddenKeys],
  );

  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenKeys.has(c.key)),
    [columns, hiddenKeys],
  );

  const toggleColumn = useCallback(
    (key: string) => {
      setHiddenKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        saveLocalJson(`${storageKey}:hidden`, Array.from(next));
        return next;
      });
    },
    [storageKey],
  );

  const persist = useCallback(
    (next: Record<string, number>) => {
      saveLocalJson(storageKey, next);
    },
    [storageKey],
  );

  const gridTemplateColumns = useMemo(
    () =>
      [
        "minmax(min(var(--tmx-sidebar), 50%), 1fr)",
        ...visibleColumns.map((c) => `minmax(0, ${widths[c.key]}px)`),
      ].join(" "),
    [visibleColumns, widths],
  );

  const startResize = useCallback(
    (key: string, event: React.MouseEvent) => {
      const column = columns.find((c) => c.key === key);
      if (!column) return;
      event.preventDefault();
      event.stopPropagation();

      const startX = event.clientX;
      const startWidth = widthsRef.current[key];
      setResizingKey(key);

      const onMove = (e: MouseEvent) => {
        // The handle sits on the column's start edge, so dragging toward the
        // end narrows the column.
        const moved = (e.clientX - startX) * inlineSign();
        const next = clamp(startWidth - moved, column);
        if (next !== widthsRef.current[key]) {
          setWidths((prev) => ({ ...prev, [key]: next }));
        }
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        setResizingKey(null);
        persist(widthsRef.current);

        // The browser dispatches a click to the common ancestor of the
        // mousedown/mouseup targets, which here is the sortable header cell.
        // Swallow that one click so finishing a drag never toggles the sort.
        const swallow = (e: MouseEvent) => {
          e.stopPropagation();
          e.preventDefault();
        };
        document.addEventListener("click", swallow, { capture: true });
        setTimeout(
          () =>
            document.removeEventListener("click", swallow, { capture: true }),
          0,
        );
      };

      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },
    [columns, persist],
  );

  const resetColumn = useCallback(
    (key: string) => {
      const column = columns.find((c) => c.key === key);
      if (!column) return;
      setWidths((prev) => {
        const next = { ...prev, [key]: column.defaultWidth };
        persist(next);
        return next;
      });
    },
    [columns, persist],
  );

  const stepColumn = useCallback(
    (key: string, event: React.KeyboardEvent) => {
      const column = columns.find((c) => c.key === key);
      const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
      if (!column || !step) return;
      event.preventDefault();
      event.stopPropagation();
      setWidths((prev) => {
        const width = clamp(prev[key] + step * inlineSign(), column);
        const next = { ...prev, [key]: width };
        persist(next);
        return next;
      });
    },
    [columns, persist],
  );

  const getHandleProps = useCallback(
    (key: string) => ({
      onKeyDown: (event: React.KeyboardEvent) => stepColumn(key, event),
      "aria-valuenow": widths[key],
      "aria-valuemin":
        columns.find((c) => c.key === key)?.minWidth ?? DEFAULT_MIN,
      "aria-valuemax":
        columns.find((c) => c.key === key)?.maxWidth ?? DEFAULT_MAX,
      onMouseDown: (event: React.MouseEvent) => startResize(key, event),
      onDoubleClick: (event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        resetColumn(key);
      },
      onClick: (event: React.MouseEvent) => event.stopPropagation(),
      "data-resizing": resizingKey === key ? "true" : undefined,
    }),
    [startResize, resetColumn, resizingKey, stepColumn, widths, columns],
  );

  return {
    widths,
    gridTemplateColumns,
    getHandleProps,
    resizingKey,
    columns,
    visibleColumns,
    isVisible,
    toggleColumn,
  };
}

export type ResizableColumns = ReturnType<typeof useResizableColumns>;

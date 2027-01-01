import { inlineSign } from "@/i18n/direction";
import { remScale } from "@/lib/rem";
import { remToPx } from "@/theme/length";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { RowAction } from "@/components/row-actions";

export interface TableColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** The value to sort by. Without it the column can't be sorted. */
  sortValue?: (row: T) => string | number | null | undefined;
  /** Starting width in pixels at the Normal interface size. The last column fills what is left, or the one marked `fill`. */
  width?: number;
  minWidth?: number;
  /** Takes the space that is left, in place of the last column. */
  fill?: boolean;
  align?: "start" | "end";
  /** Paths, ids and numbers use the mono font. */
  mono?: boolean;
  /** Secondary text in the dim color. */
  dim?: boolean;
  /** Full text for the tooltip when the cell is cut. Text cells get it on their own. */
  title?: (row: T) => string | undefined;
}

export interface TableSort {
  column: string;
  direction: "asc" | "desc";
}

/** Above this many rows only the visible ones are drawn. */
export const VIRTUAL_FROM = 100;

const DEFAULT_WIDTH = 160;
const MIN_WIDTH = 48;

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).localeCompare(String(b), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

/** Rows in the chosen order, kept together by group. */
export function orderRows<T>(
  rows: T[],
  columns: TableColumn<T>[],
  sort: TableSort | null,
  groupBy: ((row: T) => string) | undefined,
  groupOrder: readonly string[] | undefined,
  presorted: boolean,
): T[] {
  const value =
    sort && columns.find((entry) => entry.id === sort.column)?.sortValue;
  const ordered =
    value && !presorted
      ? [...rows].sort(
          (a, b) =>
            compare(value(a), value(b)) * (sort.direction === "asc" ? 1 : -1),
        )
      : rows;
  if (!groupBy) return ordered;
  const groups = new Map<string, T[]>();
  for (const row of ordered) {
    const key = groupBy(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  const place = (key: string) => {
    const index = groupOrder?.indexOf(key) ?? -1;
    return index < 0 ? Infinity : index;
  };
  return [...groups.entries()]
    .sort(([a], [b]) =>
      place(a) === place(b) ? compare(a, b) : place(a) - place(b),
    )
    .flatMap(([, group]) => group);
}

/** The next sort after a click on a column head. */
export function nextSort(
  sort: TableSort | null,
  column: string,
): TableSort | null {
  if (sort?.column !== column) return { column, direction: "asc" };
  return sort.direction === "asc" ? { column, direction: "desc" } : null;
}

/** Only the rows in view are drawn in a long list, with space for the rest. */
export function useTableRows(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  count: number,
  tall: boolean,
) {
  const virtual = count > VIRTUAL_FROM;
  // Read once per render: reading styles per row cost 2 style reads x 500 rows.
  const rowPx = virtual
    ? remToPx(
        scrollRef.current,
        tall ? "--tmx-touch" : "--tmx-row",
        tall ? 44 : 30,
      ) + 1
    : 0;
  const virtualizer = useVirtualizer({
    count: virtual ? count : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowPx,
    overscan: 12,
  });
  const items = virtual
    ? virtualizer.getVirtualItems()
    : Array.from({ length: count }, (_, index) => ({
        index,
        start: 0,
        end: 0,
      }));
  const last = items[items.length - 1];
  return {
    items,
    padTop: virtual && items.length ? items[0].start : 0,
    padBottom: virtual && last ? virtualizer.getTotalSize() - last.end : 0,
    measure: virtual ? virtualizer.measureElement : undefined,
    scrollTo: virtual
      ? (index: number) => virtualizer.scrollToIndex(index)
      : undefined,
  };
}

/** Tells the caller which rows are really on screen. */
export function useVisibleRows<T>(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  rows: T[],
  first: number | undefined,
  last: number | undefined,
  report: ((rows: T[]) => void) | undefined,
) {
  React.useEffect(() => {
    const root = scrollRef.current;
    if (!root || !report) return;
    const visible = new Set<number>();
    const headHeight =
      root.querySelector("thead")?.getBoundingClientRect().height ?? 0;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.index);
          if (entry.isIntersecting && entry.intersectionRatio > 0)
            visible.add(index);
          else visible.delete(index);
        }
        report([...visible].sort((a, b) => a - b).map((index) => rows[index]));
      },
      { root, rootMargin: `-${headHeight}px 0% 0% 0%` },
    );
    root
      .querySelectorAll("tr[data-index]")
      .forEach((row) => observer.observe(row));
    if (!rows.length) report([]);
    return () => observer.disconnect();
  }, [scrollRef, rows, first, last, report]);
}

export interface RowSelection {
  /** False when the table has no checkboxes. */
  on: boolean;
  has: (key: string) => boolean;
  all: boolean;
  some: boolean;
  /** A click, or an arrow key with Shift held. */
  select: (
    index: number,
    event?: React.MouseEvent | React.KeyboardEvent,
  ) => void;
  toggle: (index: number) => void;
  toggleGroup: (members: string[]) => void;
  toggleAll: () => void;
  /** Where a Shift range starts, unless one is already set. */
  anchorAt: (index: number) => void;
}

export function useRowSelection(
  keys: string[],
  selected: ReadonlySet<string> | undefined,
  onChange: ((next: Set<string>) => void) | undefined,
): RowSelection {
  // A key, not a place: filtering and sorting move rows around.
  const anchor = React.useRef<string | null>(null);
  const on = !!selected && !!onChange;
  const has = (key: string) => on && selected.has(key);
  const exists = (index: number) => on && keys[index] !== undefined;

  const toggle = (index: number) => {
    if (!exists(index)) return;
    const next = new Set(selected);
    if (next.has(keys[index])) next.delete(keys[index]);
    else next.add(keys[index]);
    anchor.current = keys[index];
    onChange!(next);
  };

  return {
    on,
    has,
    all: keys.length > 0 && keys.every(has),
    some: keys.some(has),
    toggle,
    select: (index, event) => {
      if (!exists(index)) return;
      const from =
        anchor.current === null ? -1 : keys.indexOf(anchor.current as string);
      if (event?.shiftKey && from >= 0) {
        const next = new Set(selected);
        for (let i = Math.min(from, index); i <= Math.max(from, index); i++)
          next.add(keys[i]);
        onChange!(next);
      } else if (
        event &&
        (event.ctrlKey || event.metaKey || event.type === "keydown")
      ) {
        toggle(index);
      } else {
        anchor.current = keys[index];
        onChange!(new Set([keys[index]]));
      }
    },
    toggleGroup: (members) => {
      if (!on) return;
      const next = new Set(selected);
      const all = members.every((key) => next.has(key));
      for (const key of members) {
        if (all) next.delete(key);
        else next.add(key);
      }
      onChange!(next);
    },
    toggleAll: () => {
      if (on) onChange!(keys.every(has) ? new Set() : new Set(keys));
    },
    anchorAt: (index) => {
      if (anchor.current !== null && keys.includes(anchor.current)) return;
      anchor.current = keys[index] ?? null;
    },
  };
}

/** One row is the Tab stop; arrows, Home and End move from it. */
export function useRowFocus(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  count: number,
  items: readonly { index: number }[],
  scrollTo: ((index: number) => void) | undefined,
  selection: RowSelection,
  open: ((index: number) => void) | undefined,
) {
  const [focusIndex, setFocusIndex] = React.useState(0);
  // The focused row can be filtered or scrolled away. A row that is drawn has
  // to take its place or Tab skips the whole table.
  const tabIndex = items.some((item) => item.index === focusIndex)
    ? focusIndex
    : items[0]?.index;

  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(count - 1, index));
    setFocusIndex(clamped);
    scrollTo?.(clamped);
    requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector<HTMLElement>(`tr[data-index="${clamped}"]`)
        ?.focus();
    });
  };

  const step = (event: React.KeyboardEvent, from: number, to: number) => {
    if (event.shiftKey) selection.anchorAt(from);
    focusRow(to);
    if (event.shiftKey) selection.select(to, event);
  };

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case "ArrowDown":
        step(event, index, index + 1);
        break;
      case "ArrowUp":
        step(event, index, index - 1);
        break;
      case "Home":
        focusRow(0);
        break;
      case "End":
        focusRow(count - 1);
        break;
      case " ":
        selection.toggle(index);
        break;
      case "Enter":
        open?.(index);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return { tabIndex, setFocusIndex, onKeyDown };
}

/** Widths the person set, by dragging a column edge or from its menu. */
export function useColumnWidths<T>(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  columns: TableColumn<T>[],
  selectable: boolean,
) {
  const { t } = useTranslation();
  const [widths, setWidths] = React.useState<Record<string, number>>({});
  const marked = columns.findIndex((column) => column.fill);
  const fillIndex = marked < 0 ? columns.length - 1 : marked;
  // A starting width follows the interface size; a width the person set is
  // real pixels already.
  const scale = remScale();
  const scaled = (width: number) => Math.round(width * scale);
  const startOf = (column: TableColumn<T>) => column.width ?? DEFAULT_WIDTH;
  const widthOf = (column: TableColumn<T>, index: number) =>
    widths[column.id] ??
    (index === fillIndex ? undefined : scaled(startOf(column)));
  const columnsWidth = columns.reduce(
    (sum, column, index) =>
      sum +
      (widthOf(column, index) ??
        scaled(column.minWidth ?? Math.min(startOf(column), DEFAULT_WIDTH))),
    0,
  );
  const set = (column: TableColumn<T>, width: number) =>
    setWidths((current) => ({
      ...current,
      [column.id]: Math.max(column.minWidth ?? MIN_WIDTH, Math.round(width)),
    }));

  const startResize = (event: React.PointerEvent, column: TableColumn<T>) => {
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget as HTMLElement;
    const startWidth =
      target.closest("th")?.getBoundingClientRect().width ?? DEFAULT_WIDTH;
    const startX = event.clientX;
    target.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) =>
      set(column, startWidth + (moveEvent.clientX - startX) * inlineSign());
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  // The same without dragging: the column head's right click menu.
  const widthActions = (column: TableColumn<T>): RowAction[] => {
    const change = (by: number) => {
      const head = [...(scrollRef.current?.querySelectorAll("th") ?? [])].at(
        columns.indexOf(column) + (selectable ? 1 : 0),
      );
      const now =
        widths[column.id] ??
        (head?.getBoundingClientRect().width || column.width || DEFAULT_WIDTH);
      set(column, now * by);
    };
    return [
      {
        id: "wider",
        label: t("common.columnWider"),
        onSelect: () => change(1.25),
      },
      {
        id: "narrower",
        label: t("common.columnNarrower"),
        onSelect: () => change(0.8),
      },
      {
        id: "reset",
        label: t("common.columnReset"),
        disabled: widths[column.id] === undefined,
        onSelect: () =>
          setWidths(({ [column.id]: _gone, ...others }) => others),
      },
    ];
  };

  return { widthOf, columnsWidth, startResize, widthActions };
}

/**
 * The action column: room for one menu button, or for a button per action
 * while the table is wide enough for all columns and buttons. It goes by the
 * table's own width, so a split pane gets the menu too.
 */
export function useActionColumn(
  ref: React.RefObject<HTMLDivElement | null>,
  {
    buttonIds,
    columnsWidth,
    extraCols,
    selectable,
  }: {
    buttonIds: readonly string[] | undefined;
    columnsWidth: number;
    extraCols: number;
    selectable: boolean;
  },
) {
  const [room, setRoom] = React.useState(0);
  const count = buttonIds?.length ?? 0;
  React.useLayoutEffect(() => {
    const root = ref.current;
    if (!count || !root || typeof ResizeObserver === "undefined") return;
    const measure = () => setRoom(root.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [ref, count]);

  const menu = {
    buttonIds: undefined,
    col: {
      className: "w-action-row pointer-coarse:w-touch",
      style: undefined,
    },
    minWidth: extraCols
      ? `calc(${columnsWidth}px + ${extraCols} * max(var(--spacing-action-row), var(--spacing-touch)))`
      : columnsWidth,
  };
  if (!count || !room) return menu;
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const size = (name: string, fallback: number) =>
    remToPx(ref.current, name, fallback);
  const touch = size("--tmx-touch", 44);
  const button = coarse ? touch : size("--tmx-control", 28);
  const select = coarse ? touch : size("--tmx-action-row", 40);
  const width = count * button + 2 * size("--tmx-space-1", 4);
  const tableWidth = columnsWidth + (selectable ? select : 0) + width;
  if (room < tableWidth) return menu;
  return {
    buttonIds,
    col: { className: undefined, style: { width } },
    minWidth: tableWidth,
  };
}

import { inlineSign } from "@/i18n/direction";
import { remToPx } from "@/theme/length";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { useVirtualizer } from "@tanstack/react-virtual";
import { TriangleDownIcon, TriangleUpIcon } from "@/components/icons";
import { IconButton } from "@/components/button";
import { KebabHorizontalIcon } from "@/components/icons";
import { Checkbox } from "@/components/checkbox";
import {
  RowActionButtons,
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";
import { insideRow } from "@/components/inside-row";
import { cn } from "@/lib/utils";
import { useInCard } from "@/components/card-context";

export interface TableColumn<T> {
  id: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** The value to sort by. Without it the column can't be sorted. */
  sortValue?: (row: T) => string | number | null | undefined;
  /** Starting width in pixels. The last column fills what is left, or the one marked `fill`. */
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

/**
 * The action column: room for one menu button, or for a button per action
 * while the table is wide enough for all columns and buttons. It goes by the
 * table's own width, so a split pane gets the menu too.
 */
function useActionColumn(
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

/** The last cell of a row: its action buttons or its menu button. */
function ActionCell<T>({
  row,
  actions,
  buttonIds,
  onRowMenu,
  line,
  height,
}: {
  row: T;
  actions: RowAction[] | undefined;
  buttonIds: readonly string[] | undefined;
  onRowMenu?: (row: T, position: { x: number; y: number }) => void;
  line: string;
  height: string;
}) {
  const { t } = useTranslation();
  // An action without a slot would be lost, so such a row keeps its menu.
  const slots = actions?.every((action) => buttonIds?.includes(action.id))
    ? buttonIds
    : undefined;
  return (
    <td className={cn(line, "px-1 text-end pointer-coarse:px-0")}>
      <div className={cn("flex items-center justify-end", height)}>
        {onRowMenu && (
          <IconButton
            label={t("common.moreActions")}
            onDoubleClick={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              const rect = event.currentTarget.getBoundingClientRect();
              onRowMenu(row, { x: rect.left, y: rect.bottom });
            }}
          >
            <KebabHorizontalIcon />
          </IconButton>
        )}
        {actions && slots && <RowActionButtons actions={actions} ids={slots} />}
        {actions && !slots && <RowMenuButton actions={actions} />}
      </div>
    </td>
  );
}

/** The line that names a folder, with a box to select all of it. */
function GroupRow({
  name,
  hint,
  members,
  selected,
  onToggle,
  first,
  colSpan,
  inCard,
}: {
  name: string;
  hint: string | undefined;
  members: string[];
  /** Given when rows can be selected. */
  selected: ReadonlySet<string> | undefined;
  onToggle: () => void;
  first: boolean;
  colSpan: number;
  inCard: boolean;
}) {
  const { t } = useTranslation();
  const all =
    members.length > 0 && members.every((member) => selected?.has(member));
  const some = members.some((member) => selected?.has(member));
  const top = !first && "line-t";
  return (
    <tr
      data-slot="table-group"
      className={cn("h-row", inCard ? "bg-frame" : "bg-content")}
    >
      {selected && (
        <td className={cn(top, "line-b px-3")}>
          <div className="flex h-row items-center">
            <Checkbox
              aria-label={t("common.selectGroup", { name })}
              checked={all ? true : some ? "indeterminate" : false}
              onCheckedChange={onToggle}
            />
          </div>
        </td>
      )}
      <th
        scope="rowgroup"
        colSpan={colSpan - (selected ? 1 : 0)}
        className={cn(top, "line-b px-3 text-start font-strong")}
      >
        <div className="flex h-row min-w-0 items-center gap-2">
          <span className="shrink-0 truncate">{name}</span>
          <span className="shrink-0 font-normal text-fg-dim tabular-nums">
            {members.length}
          </span>
          {hint && (
            <span
              className="min-w-0 truncate text-small font-normal text-fg-dim"
              title={hint}
            >
              {hint}
            </span>
          )}
        </div>
      </th>
    </tr>
  );
}

/**
 * A real table, edge to edge. The head sticks on the content color; the
 * table draws the line under its head and between rows itself. Columns can
 * be sorted and resized, rows selected and opened, and every row with
 * actions gets a menu button (or buttons, see rowButtons) and the same right
 * click menu. Big lists only
 * draw the rows in view.
 */
export function Table<T>({
  columns,
  rows,
  rowKey,
  label,
  sort: sortProp,
  onSortChange,
  selected,
  onSelectedChange,
  rowActions,
  rowButtons,
  rowUnread,
  onRowMenu,
  groupBy,
  groupOrder,
  groupHint,
  onVisibleRowsChange,
  onRowOpen,
  openOnClick = false,
  tall = false,
  presorted = false,
  state,
  className,
}: {
  columns: TableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  label: string;
  sort?: TableSort | null;
  onSortChange?: (sort: TableSort | null) => void;
  /** Turns on selection, with a box on each row. */
  selected?: ReadonlySet<string>;
  onSelectedChange?: (next: Set<string>) => void;
  onRowMenu?: (row: T, position: { x: number; y: number }) => void;
  rowActions?: (row: T) => RowAction[];
  /**
   * Every action id a row can have, in order. A table wide enough shows the
   * actions as icon buttons instead of the menu button.
   */
  rowButtons?: readonly string[];
  /** Tints the row. The cell that names the row draws the UnreadDot. */
  rowUnread?: (row: T) => boolean;
  groupBy?: (row: T) => string;
  /** Groups in this order; any other group follows by name. */
  groupOrder?: readonly string[];
  /** Dim text after a group's name. */
  groupHint?: (group: string) => string | undefined;
  onVisibleRowsChange?: (rows: T[]) => void;
  /** Double click or Enter. */
  openOnClick?: boolean;
  onRowOpen?: (row: T) => void;
  /** Rows a touch target high, for two lines of text on a phone. */
  tall?: boolean;
  /** The rows already come in the chosen order; the head only reports clicks. */
  presorted?: boolean;
  /** Shown under the head in place of rows: empty, loading or an error. */
  state?: React.ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [ownSort, setOwnSort] = React.useState<TableSort | null>(null);
  const sort = sortProp !== undefined ? sortProp : ownSort;
  const [widths, setWidths] = React.useState<Record<string, number>>({});
  const [focusIndex, setFocusIndex] = React.useState(0);
  const anchor = React.useRef<number | null>(null);
  const selectable = !!selected && !!onSelectedChange;
  // In a card the card draws the box and the color, and its line ends the rows.
  const inCard = useInCard();

  const sorted = React.useMemo(() => {
    const column = sort && columns.find((entry) => entry.id === sort.column);
    const value = column?.sortValue;
    const ordered =
      sort && value && !presorted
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
    return [...groups.keys()]
      .sort((a, b) =>
        place(a) === place(b) ? compare(a, b) : place(a) - place(b),
      )
      .flatMap((key) => groups.get(key)!);
  }, [rows, columns, sort, groupBy, groupOrder, presorted]);

  const virtual = sorted.length > VIRTUAL_FROM;
  // Read once per render: reading styles per row cost 2 style reads x 500 rows.
  const rowPx = virtual
    ? remToPx(
        scrollRef.current,
        tall ? "--tmx-touch" : "--tmx-row",
        tall ? 44 : 30,
      ) + 1
    : 0;
  const rowHeight = tall ? "h-touch" : "h-row";
  const virtualizer = useVirtualizer({
    count: virtual ? sorted.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowPx,
    overscan: 12,
  });
  const items = virtual
    ? virtualizer.getVirtualItems()
    : sorted.map((_, index) => ({ index, start: 0, end: 0 }));
  const padTop = virtual && items.length ? items[0].start : 0;
  const padBottom =
    virtual && items.length
      ? virtualizer.getTotalSize() - items[items.length - 1].end
      : 0;

  const first = items[0]?.index;
  const last = items[items.length - 1]?.index;
  React.useEffect(() => {
    const root = scrollRef.current;
    if (!root || !onVisibleRowsChange) return;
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
        onVisibleRowsChange(
          [...visible].sort((a, b) => a - b).map((index) => sorted[index]),
        );
      },
      { root, rootMargin: `-${headHeight}px 0% 0% 0%` },
    );
    root
      .querySelectorAll("tr[data-index]")
      .forEach((row) => observer.observe(row));
    if (!sorted.length) onVisibleRowsChange([]);
    return () => observer.disconnect();
  }, [sorted, first, last, onVisibleRowsChange]);

  const setSort = (column: TableColumn<T>) => {
    if (!column.sortValue) return;
    const next: TableSort | null =
      sort?.column !== column.id
        ? { column: column.id, direction: "asc" }
        : sort.direction === "asc"
          ? { column: column.id, direction: "desc" }
          : null;
    if (onSortChange) onSortChange(next);
    if (sortProp === undefined) setOwnSort(next);
  };

  const keys = React.useMemo(() => sorted.map(rowKey), [sorted, rowKey]);
  const groupKeys = React.useMemo(() => {
    const map = new Map<string, string[]>();
    if (!groupBy) return map;
    sorted.forEach((row, index) => {
      const name = groupBy(row);
      const list = map.get(name);
      if (list) list.push(keys[index]);
      else map.set(name, [keys[index]]);
    });
    return map;
  }, [sorted, keys, groupBy]);

  const toggleGroup = (name: string) => {
    if (!selectable) return;
    const members = groupKeys.get(name) ?? [];
    const next = new Set(selected);
    const all = members.every((key) => next.has(key));
    for (const key of members) {
      if (all) next.delete(key);
      else next.add(key);
    }
    onSelectedChange!(next);
  };

  const select = (
    index: number,
    event?: React.MouseEvent | React.KeyboardEvent,
  ) => {
    if (!selectable) return;
    const key = keys[index];
    const next = new Set(selected);
    if (event?.shiftKey && anchor.current !== null) {
      const [from, to] = [anchor.current, index].sort((a, b) => a - b);
      for (let i = from; i <= to; i++) next.add(keys[i]);
    } else if (
      event &&
      (event.ctrlKey || event.metaKey || event.type === "keydown")
    ) {
      if (next.has(key)) next.delete(key);
      else next.add(key);
      anchor.current = index;
    } else {
      next.clear();
      next.add(key);
      anchor.current = index;
    }
    onSelectedChange!(next);
  };

  const toggleOne = (index: number) => {
    if (!selectable) return;
    const next = new Set(selected);
    if (next.has(keys[index])) next.delete(keys[index]);
    else next.add(keys[index]);
    anchor.current = index;
    onSelectedChange!(next);
  };

  const allSelected =
    selectable && keys.length > 0 && keys.every((key) => selected!.has(key));
  const someSelected = selectable && keys.some((key) => selected!.has(key));

  const focusRow = (index: number) => {
    const clamped = Math.max(0, Math.min(sorted.length - 1, index));
    setFocusIndex(clamped);
    if (virtual) virtualizer.scrollToIndex(clamped);
    requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelector<HTMLElement>(`tr[data-index="${clamped}"]`)
        ?.focus();
    });
  };

  const onRowKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.target !== event.currentTarget) return;
    switch (event.key) {
      case "ArrowDown":
        focusRow(index + 1);
        if (event.shiftKey) select(index + 1, event);
        break;
      case "ArrowUp":
        focusRow(index - 1);
        if (event.shiftKey) select(index - 1, event);
        break;
      case "Home":
        focusRow(0);
        break;
      case "End":
        focusRow(sorted.length - 1);
        break;
      case " ":
        toggleOne(index);
        break;
      case "Enter":
        onRowOpen?.(sorted[index]);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  const startResize = (event: React.PointerEvent, column: TableColumn<T>) => {
    event.preventDefault();
    event.stopPropagation();
    const th = (event.currentTarget as HTMLElement).closest("th");
    const startWidth = th?.getBoundingClientRect().width ?? DEFAULT_WIDTH;
    const startX = event.clientX;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const move = (moveEvent: PointerEvent) => {
      const width = Math.max(
        column.minWidth ?? MIN_WIDTH,
        Math.round(startWidth + (moveEvent.clientX - startX) * inlineSign()),
      );
      setWidths((current) => ({ ...current, [column.id]: width }));
    };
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
      setWidths((current) => ({
        ...current,
        [column.id]: Math.max(
          column.minWidth ?? MIN_WIDTH,
          Math.round(now * by),
        ),
      }));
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

  /** What a row is called: the text of its first column. */
  const nameOf = (row: T) => {
    const column = columns[0];
    const content = column?.cell(row);
    return typeof content === "string" || typeof content === "number"
      ? String(content)
      : (column?.title?.(row) ??
          (column?.sortValue
            ? String(column.sortValue(row) ?? "")
            : undefined));
  };

  const marked = columns.findIndex((column) => column.fill);
  const fillIndex = marked < 0 ? columns.length - 1 : marked;
  const widthOf = (column: TableColumn<T>, index: number) =>
    index === fillIndex && widths[column.id] === undefined
      ? undefined
      : (widths[column.id] ?? column.width ?? DEFAULT_WIDTH);
  const minTableWidth = columns.reduce(
    (sum, column, index) =>
      sum +
      (widthOf(column, index) ??
        column.minWidth ??
        Math.min(column.width ?? DEFAULT_WIDTH, DEFAULT_WIDTH)),
    0,
  );
  const extraCols = (selectable ? 1 : 0) + (rowActions || onRowMenu ? 1 : 0);
  const colSpan = columns.length + extraCols;
  const column = useActionColumn(scrollRef, {
    buttonIds: rowActions ? rowButtons : undefined,
    columnsWidth: minTableWidth,
    extraCols,
    selectable,
  });

  return (
    <div
      ref={scrollRef}
      data-slot="table"
      className={cn(
        "relative min-h-0 flex-1 overflow-auto",
        inCard ? "bg-frame" : "bg-content",
        className,
      )}
    >
      <table
        aria-label={label}
        aria-rowcount={sorted.length + 1}
        className="w-full table-fixed border-separate border-spacing-0 text-normal text-fg"
        style={{ minWidth: column.minWidth }}
      >
        <colgroup>
          {selectable && (
            <col className="w-action-row pointer-coarse:w-touch" />
          )}
          {columns.map((column, index) => {
            const width = widthOf(column, index);
            return (
              <col
                key={column.id}
                style={width === undefined ? undefined : { width }}
              />
            );
          })}
          {(rowActions || onRowMenu) && <col {...column.col} />}
        </colgroup>
        <thead
          className={cn(
            "sticky top-0 z-10",
            inCard ? "bg-frame" : "bg-content",
          )}
        >
          <tr className="h-table-head">
            {selectable && (
              <th className="line-b px-3 text-start align-middle">
                <Checkbox
                  aria-label={t("common.selectAll", {
                    defaultValue: "Select all",
                  })}
                  checked={
                    allSelected ? true : someSelected ? "indeterminate" : false
                  }
                  onCheckedChange={() =>
                    onSelectedChange!(allSelected ? new Set() : new Set(keys))
                  }
                />
              </th>
            )}
            {columns.map((column, index) => {
              const active = sort?.column === column.id ? sort.direction : null;
              return (
                <RowContextMenu
                  key={column.id}
                  actions={
                    index < columns.length - 1
                      ? widthActions(column)
                      : undefined
                  }
                >
                  <th
                    scope="col"
                    // The width menu needs the focus; a sort button has it.
                    tabIndex={
                      !column.sortValue && index < columns.length - 1
                        ? 0
                        : undefined
                    }
                    aria-sort={
                      active === "asc"
                        ? "ascending"
                        : active === "desc"
                          ? "descending"
                          : undefined
                    }
                    className={cn(
                      "relative line-b px-3 font-normal text-fg-dim",
                      column.align === "end" ? "text-end" : "text-start",
                    )}
                  >
                    {column.sortValue ? (
                      <button
                        type="button"
                        onClick={() => setSort(column)}
                        className={cn(
                          "inline-flex max-w-full items-center gap-1 rounded-control outline-none hover:text-fg focus-visible:text-fg [&_svg]:size-icon",
                          active && "text-fg",
                          column.align === "end" && "flex-row-reverse",
                        )}
                      >
                        <span className="truncate">{column.header}</span>
                        {active === "asc" && <TriangleUpIcon />}
                        {active === "desc" && <TriangleDownIcon />}
                      </button>
                    ) : column.header === "" ? (
                      <span className="sr-only">{t("common.actions")}</span>
                    ) : (
                      <span className="block truncate">{column.header}</span>
                    )}
                    {index < columns.length - 1 && (
                      <span
                        aria-hidden
                        data-slot="column-resize"
                        title={t("common.resizeColumn", {
                          defaultValue: "Resize column",
                        })}
                        data-motion=""
                        onPointerDown={(event) => startResize(event, column)}
                        className="absolute inset-y-0 -inset-e-1 z-10 flex w-2 cursor-col-resize touch-none justify-center"
                      >
                        <span aria-hidden className="h-full line-s" />
                      </span>
                    )}
                  </th>
                </RowContextMenu>
              );
            })}
            {(rowActions || onRowMenu) && (
              <th scope="col" className="line-b">
                <span className="sr-only">{t("common.actions")}</span>
              </th>
            )}
          </tr>
        </thead>
        {padTop > 0 && (
          <tbody>
            <tr aria-hidden style={{ height: padTop }}>
              <td colSpan={colSpan} />
            </tr>
          </tbody>
        )}
        {items.map(({ index }) => {
          const row = sorted[index];
          const key = keys[index];
          const isSelected = selectable && selected!.has(key);
          const actions = rowActions?.(row);
          const name = selectable ? nameOf(row) : undefined;
          const beginsGroup =
            groupBy &&
            (index === 0 || groupBy(row) !== groupBy(sorted[index - 1]));
          const line = cn(
            index > 0 && !beginsGroup && "line-t",
            index === sorted.length - 1 && !inCard && "line-b",
          );
          const groupName = beginsGroup && groupBy ? groupBy(row) : null;
          return (
            <tbody
              key={key}
              data-index={index}
              ref={virtual ? virtualizer.measureElement : undefined}
            >
              {groupName !== null && (
                <GroupRow
                  name={groupName}
                  hint={groupHint?.(groupName)}
                  members={groupKeys.get(groupName) ?? []}
                  selected={selectable ? selected : undefined}
                  onToggle={() => toggleGroup(groupName)}
                  first={index === 0}
                  colSpan={colSpan}
                  inCard={inCard}
                />
              )}
              <RowContextMenu actions={actions}>
                <tr
                  data-index={index}
                  aria-rowindex={index + 2}
                  aria-selected={selectable ? isSelected : undefined}
                  data-selected={isSelected || undefined}
                  data-unread={rowUnread?.(row) || undefined}
                  tabIndex={index === focusIndex ? 0 : -1}
                  onFocus={() => setFocusIndex(index)}
                  onClick={(event) => {
                    if (!insideRow(event)) return;
                    if (openOnClick) onRowOpen?.(row);
                    else select(index, event);
                  }}
                  onDoubleClick={(event) => {
                    if (insideRow(event)) onRowOpen?.(row);
                  }}
                  onContextMenu={(event) => {
                    if (onRowMenu) {
                      event.preventDefault();
                      onRowMenu(row, { x: event.clientX, y: event.clientY });
                    }
                    if (selectable && !isSelected) select(index);
                  }}
                  onKeyDown={(event) => onRowKeyDown(event, index)}
                  className={cn(
                    rowUnread?.(row) && "bg-unread",
                    "group cursor-default outline-none hover:bg-hover focus-visible:bg-hover data-selected:bg-selected data-selected:text-selected-fg",
                    rowHeight,
                  )}
                >
                  {selectable && (
                    <td className={cn(line, "px-3 align-middle")}>
                      <div className={cn("flex items-center", rowHeight)}>
                        <Checkbox
                          aria-label={
                            name
                              ? t("common.selectRowNamed", { name })
                              : t("common.selectRow", {
                                  defaultValue: "Select row",
                                })
                          }
                          checked={isSelected}
                          onClick={(event) => event.stopPropagation()}
                          onCheckedChange={() => toggleOne(index)}
                        />
                      </div>
                    </td>
                  )}
                  {columns.map((column) => {
                    const content = column.cell(row);
                    const tip =
                      column.title?.(row) ??
                      (typeof content === "string" ||
                      typeof content === "number"
                        ? String(content)
                        : undefined);
                    return (
                      <td
                        key={column.id}
                        className={cn(
                          line,
                          "overflow-hidden text-ellipsis whitespace-nowrap px-3",
                          column.align === "end" && "text-end",
                          column.mono && "font-mono",
                          column.dim &&
                            "text-fg-dim group-data-selected:text-selected-fg",
                        )}
                      >
                        <div
                          className={cn(
                            "flex min-w-0 items-center overflow-hidden",
                            rowHeight,
                            column.align === "end" && "justify-end",
                          )}
                        >
                          <div className="min-w-0 flex-1 truncate" title={tip}>
                            {content}
                          </div>
                        </div>
                      </td>
                    );
                  })}
                  {(rowActions || onRowMenu) && (
                    <ActionCell
                      row={row}
                      actions={actions}
                      buttonIds={column.buttonIds}
                      onRowMenu={onRowMenu}
                      line={line}
                      height={rowHeight}
                    />
                  )}
                </tr>
              </RowContextMenu>
            </tbody>
          );
        })}
        {padBottom > 0 && (
          <tbody>
            <tr aria-hidden style={{ height: padBottom }}>
              <td colSpan={colSpan} />
            </tr>
          </tbody>
        )}
      </table>
      {sorted.length === 0 && state}
    </div>
  );
}

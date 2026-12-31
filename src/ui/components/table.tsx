import * as React from "react";
import { useInCard } from "@/components/card-context";
import type { RowAction } from "@/components/row-actions";
import {
  nextSort,
  orderRows,
  useActionColumn,
  useColumnWidths,
  useRowFocus,
  useRowSelection,
  useTableRows,
  useVisibleRows,
  type TableColumn,
  type TableSort,
} from "@/components/table-model";
import { DataRow, GroupRow, TableHead } from "@/components/table-parts";
import { cn } from "@/lib/utils";

export {
  VIRTUAL_FROM,
  type TableColumn,
  type TableSort,
} from "@/components/table-model";

function groupMembers<T>(
  rows: T[],
  keys: string[],
  groupBy: ((row: T) => string) | undefined,
) {
  const map = new Map<string, string[]>();
  if (!groupBy) return map;
  rows.forEach((row, index) => {
    const name = groupBy(row);
    const list = map.get(name);
    if (list) list.push(keys[index]);
    else map.set(name, [keys[index]]);
  });
  return map;
}

interface TableProps<T> {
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
}

/**
 * A real table, edge to edge. The head sticks on the content color; the
 * table draws the line under its head and between rows itself. Columns can
 * be sorted and resized, rows selected and opened, and every row with
 * actions gets a menu button (or buttons, see rowButtons) and the same right
 * click menu. Big lists only draw the rows in view.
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
}: TableProps<T>) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [ownSort, setOwnSort] = React.useState<TableSort | null>(null);
  const sort = sortProp !== undefined ? sortProp : ownSort;
  // In a card the card draws the box and the color, and its line ends the rows.
  const inCard = useInCard();

  const sorted = React.useMemo(
    () => orderRows(rows, columns, sort, groupBy, groupOrder, presorted),
    [rows, columns, sort, groupBy, groupOrder, presorted],
  );
  const keys = React.useMemo(() => sorted.map(rowKey), [sorted, rowKey]);
  const members = React.useMemo(
    () => groupMembers(sorted, keys, groupBy),
    [sorted, keys, groupBy],
  );

  const view = useTableRows(scrollRef, sorted.length, tall);
  useVisibleRows(
    scrollRef,
    sorted,
    view.items[0]?.index,
    view.items[view.items.length - 1]?.index,
    onVisibleRowsChange,
  );
  const selection = useRowSelection(keys, selected, onSelectedChange);
  const focus = useRowFocus(
    scrollRef,
    sorted.length,
    view.items,
    view.scrollTo,
    selection,
    onRowOpen && ((index) => onRowOpen(sorted[index])),
  );

  const actionColumn = !!(rowActions || onRowMenu);
  const extraCols = (selection.on ? 1 : 0) + (actionColumn ? 1 : 0);
  const colSpan = columns.length + extraCols;
  const widths = useColumnWidths(scrollRef, columns, selection.on);
  const actions = useActionColumn(scrollRef, {
    buttonIds: rowActions ? rowButtons : undefined,
    columnsWidth: widths.columnsWidth,
    extraCols,
    selectable: selection.on,
  });

  const setSort = (column: TableColumn<T>) => {
    if (!column.sortValue) return;
    const next = nextSort(sort, column.id);
    onSortChange?.(next);
    if (sortProp === undefined) setOwnSort(next);
  };

  const spacer = (height: number) =>
    height > 0 && (
      <tbody>
        <tr aria-hidden style={{ height }}>
          <td colSpan={colSpan} />
        </tr>
      </tbody>
    );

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
        style={{ minWidth: actions.minWidth }}
      >
        <colgroup>
          {selection.on && (
            <col className="w-action-row pointer-coarse:w-touch" />
          )}
          {columns.map((column, index) => {
            const width = widths.widthOf(column, index);
            return (
              <col
                key={column.id}
                style={width === undefined ? undefined : { width }}
              />
            );
          })}
          {actionColumn && <col {...actions.col} />}
        </colgroup>
        <TableHead
          columns={columns}
          sort={sort}
          onSort={setSort}
          onResizeStart={widths.startResize}
          widthActions={widths.widthActions}
          selection={selection}
          actionColumn={actionColumn}
          inCard={inCard}
        />
        {spacer(view.padTop)}
        {view.items.map(({ index }) => {
          const row = sorted[index];
          const key = keys[index];
          const group = groupBy?.(row);
          const beginsGroup =
            group !== undefined &&
            (index === 0 || groupBy!(sorted[index - 1]) !== group);
          return (
            <tbody key={key} data-index={index} ref={view.measure}>
              {beginsGroup && (
                <GroupRow
                  name={group}
                  hint={groupHint?.(group)}
                  members={members.get(group) ?? []}
                  selection={selection}
                  first={index === 0}
                  colSpan={colSpan}
                  inCard={inCard}
                />
              )}
              <DataRow
                row={row}
                index={index}
                columns={columns}
                selection={selection}
                selected={selection.has(key)}
                unread={!!rowUnread?.(row)}
                tabStop={index === focus.tabIndex}
                line={cn(
                  index > 0 && !beginsGroup && "line-t",
                  index === sorted.length - 1 && !inCard && "line-b",
                )}
                height={tall ? "h-touch" : "h-row"}
                actions={rowActions?.(row)}
                actionColumn={actionColumn}
                buttonIds={actions.buttonIds}
                openOnClick={openOnClick}
                onRowOpen={onRowOpen}
                onRowMenu={onRowMenu}
                onFocus={focus.setFocusIndex}
                onKeyDown={focus.onKeyDown}
              />
            </tbody>
          );
        })}
        {spacer(view.padBottom)}
      </table>
      {sorted.length === 0 && state}
    </div>
  );
}

import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  KebabHorizontalIcon,
  TriangleDownIcon,
  TriangleUpIcon,
} from "@/components/icons";
import { IconButton } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import {
  RowActionButtons,
  RowContextMenu,
  RowMenuButton,
  type RowAction,
} from "@/components/row-actions";
import { useInCard } from "@/components/card-context";
import { insideRow } from "@/components/inside-row";
import { cn } from "@/lib/utils";
import type {
  RowSelection,
  TableColumn,
  TableSort,
} from "@/components/table-model";

/** The last column stays in view when the table is wider than its place. */
const PINNED = "sticky end-0";

/** The row's own color without what scrolls behind it. */
function pinnedCell(inCard: boolean) {
  return cn(
    PINNED,
    inCard ? "bg-frame" : "bg-content",
    "group-data-unread:bg-linear-to-r group-data-unread:from-unread group-data-unread:to-unread",
    "group-hover:bg-hover group-hover:bg-none group-focus-visible:bg-hover group-focus-visible:bg-none",
    "group-data-selected:bg-selected group-data-selected:bg-none",
  );
}

function ColumnHead<T>({
  column,
  resizable,
  sort,
  onSort,
  onResizeStart,
  widthActions,
  pinned,
}: {
  column: TableColumn<T>;
  resizable: boolean;
  pinned: string | undefined;
  sort: TableSort | null;
  onSort: (column: TableColumn<T>) => void;
  onResizeStart: (event: React.PointerEvent, column: TableColumn<T>) => void;
  widthActions: (column: TableColumn<T>) => RowAction[];
}) {
  const { t } = useTranslation();
  const active = sort?.column === column.id ? sort.direction : null;
  return (
    <RowContextMenu actions={resizable ? widthActions(column) : undefined}>
      <th
        scope="col"
        // The width menu needs the focus; a sort button has it.
        tabIndex={!column.sortValue && resizable ? 0 : undefined}
        aria-sort={
          active === "asc"
            ? "ascending"
            : active === "desc"
              ? "descending"
              : undefined
        }
        className={cn(
          "relative line-b px-3 font-normal text-fg-dim",
          pinned,
          column.align === "end" ? "text-end" : "text-start",
        )}
      >
        {column.sortValue ? (
          <button
            type="button"
            onClick={() => onSort(column)}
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
        {resizable && (
          <span
            aria-hidden
            data-slot="column-resize"
            title={t("common.resizeColumn")}
            data-motion=""
            onPointerDown={(event) => onResizeStart(event, column)}
            className="absolute inset-y-0 -inset-e-1 z-10 flex w-2 cursor-col-resize touch-none justify-center"
          >
            <span aria-hidden className="h-full line-s" />
          </span>
        )}
      </th>
    </RowContextMenu>
  );
}

export function TableHead<T>({
  columns,
  sort,
  onSort,
  onResizeStart,
  widthActions,
  selection,
  actionColumn,
  inCard,
}: {
  columns: TableColumn<T>[];
  sort: TableSort | null;
  onSort: (column: TableColumn<T>) => void;
  onResizeStart: (event: React.PointerEvent, column: TableColumn<T>) => void;
  widthActions: (column: TableColumn<T>) => RowAction[];
  selection: RowSelection;
  actionColumn: boolean;
  inCard: boolean;
}) {
  const { t } = useTranslation();
  const head = inCard ? "bg-frame" : "bg-content";
  return (
    <thead className={cn("sticky top-0 z-10", head)}>
      <tr className="h-table-head">
        {selection.on && (
          <th className="line-b px-3 text-start align-middle">
            <Checkbox
              aria-label={t("common.selectAll")}
              checked={
                selection.all ? true : selection.some ? "indeterminate" : false
              }
              onCheckedChange={selection.toggleAll}
            />
          </th>
        )}
        {columns.map((column, index) => (
          <ColumnHead
            key={column.id}
            column={column}
            resizable={index < columns.length - 1}
            sort={sort}
            onSort={onSort}
            onResizeStart={onResizeStart}
            widthActions={widthActions}
            pinned={
              !actionColumn && isButtonColumn(column)
                ? cn(PINNED, head)
                : undefined
            }
          />
        ))}
        {actionColumn && (
          <th scope="col" className={cn("line-b", PINNED, head)}>
            <span className="sr-only">{t("common.actions")}</span>
          </th>
        )}
      </tr>
    </thead>
  );
}

/** A column a page draws its own buttons in. */
function isButtonColumn<T>(column: TableColumn<T>) {
  return column.header === "";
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
  const inCard = useInCard();
  // An action without a slot would be lost, so such a row keeps its menu.
  const slots = actions?.every((action) => buttonIds?.includes(action.id))
    ? buttonIds
    : undefined;
  return (
    <td
      className={cn(
        line,
        "px-1 text-end pointer-coarse:px-0",
        pinnedCell(inCard),
      )}
    >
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
export function GroupRow({
  name,
  hint,
  members,
  selection,
  first,
  colSpan,
  inCard,
}: {
  name: string;
  hint: string | undefined;
  members: string[];
  selection: RowSelection;
  first: boolean;
  colSpan: number;
  inCard: boolean;
}) {
  const { t } = useTranslation();
  const all = members.length > 0 && members.every(selection.has);
  const some = members.some(selection.has);
  const top = !first && "line-t";
  return (
    <tr
      data-slot="table-group"
      className={cn("h-row", inCard ? "bg-frame" : "bg-content")}
    >
      {selection.on && (
        <td className={cn(top, "line-b px-3")}>
          <div className="flex h-row items-center">
            <Checkbox
              aria-label={t("common.selectGroup", { name })}
              checked={all ? true : some ? "indeterminate" : false}
              onCheckedChange={() => selection.toggleGroup(members)}
            />
          </div>
        </td>
      )}
      <th
        scope="rowgroup"
        colSpan={colSpan - (selection.on ? 1 : 0)}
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

function Cell<T>({
  row,
  column,
  line,
  height,
  pinned,
}: {
  row: T;
  column: TableColumn<T>;
  pinned: boolean;
  line: string;
  height: string;
}) {
  const content = column.cell(row);
  const inCard = useInCard();
  const tip =
    column.title?.(row) ??
    (typeof content === "string" || typeof content === "number"
      ? String(content)
      : undefined);
  return (
    <td
      className={cn(
        line,
        "overflow-hidden text-ellipsis whitespace-nowrap px-3",
        column.align === "end" && "text-end",
        column.mono && "font-mono",
        column.dim && "text-fg-dim group-data-selected:text-selected-fg",
        pinned && pinnedCell(inCard),
      )}
    >
      <div
        className={cn(
          "flex min-w-0 items-center overflow-hidden",
          height,
          column.align === "end" && "justify-end",
        )}
      >
        <div className="min-w-0 flex-1 truncate" title={tip}>
          {content}
        </div>
      </div>
    </td>
  );
}

/** What a row is called: the text of its first column. */
function nameOf<T>(row: T, column: TableColumn<T> | undefined) {
  const content = column?.cell(row);
  if (typeof content === "string" || typeof content === "number")
    return String(content);
  return (
    column?.title?.(row) ??
    (column?.sortValue ? String(column.sortValue(row) ?? "") : undefined)
  );
}

export interface DataRowProps<T> {
  row: T;
  index: number;
  columns: TableColumn<T>[];
  selection: RowSelection;
  selected: boolean;
  unread: boolean;
  tabStop: boolean;
  /** Classes for the lines above and under this row. */
  line: string;
  height: string;
  actions: RowAction[] | undefined;
  actionColumn: boolean;
  buttonIds: readonly string[] | undefined;
  openOnClick: boolean;
  onRowOpen?: (row: T) => void;
  onRowMenu?: (row: T, position: { x: number; y: number }) => void;
  onFocus: (index: number) => void;
  onKeyDown: (event: React.KeyboardEvent, index: number) => void;
}

export function DataRow<T>({
  row,
  index,
  columns,
  selection,
  selected,
  unread,
  tabStop,
  line,
  height,
  actions,
  actionColumn,
  buttonIds,
  openOnClick,
  onRowOpen,
  onRowMenu,
  onFocus,
  onKeyDown,
}: DataRowProps<T>) {
  const { t } = useTranslation();
  const name = selection.on ? nameOf(row, columns[0]) : undefined;
  return (
    <RowContextMenu actions={actions}>
      <tr
        data-index={index}
        aria-rowindex={index + 2}
        aria-selected={selection.on ? selected : undefined}
        data-selected={selected || undefined}
        data-unread={unread || undefined}
        tabIndex={tabStop ? 0 : -1}
        onFocus={() => onFocus(index)}
        onClick={(event) => {
          if (!insideRow(event)) return;
          if (openOnClick) onRowOpen?.(row);
          else selection.select(index, event);
        }}
        onDoubleClick={(event) => {
          if (insideRow(event)) onRowOpen?.(row);
        }}
        onContextMenu={(event) => {
          if (onRowMenu) {
            event.preventDefault();
            onRowMenu(row, { x: event.clientX, y: event.clientY });
          }
          if (!selected) selection.select(index);
        }}
        onKeyDown={(event) => onKeyDown(event, index)}
        className={cn(
          unread && "bg-unread",
          "group cursor-default outline-none hover:bg-hover focus-visible:bg-hover data-selected:bg-selected data-selected:text-selected-fg",
          height,
        )}
      >
        {selection.on && (
          <td className={cn(line, "px-3 align-middle")}>
            <div className={cn("flex items-center", height)}>
              <Checkbox
                aria-label={
                  name
                    ? t("common.selectRowNamed", { name })
                    : t("common.selectRow")
                }
                checked={selected}
                onClick={(event) => event.stopPropagation()}
                onCheckedChange={() => selection.toggle(index)}
              />
            </div>
          </td>
        )}
        {columns.map((column) => (
          <Cell
            key={column.id}
            row={row}
            column={column}
            line={line}
            height={height}
            pinned={!actionColumn && isButtonColumn(column)}
          />
        ))}
        {actionColumn && (
          <ActionCell
            row={row}
            actions={actions}
            buttonIds={buttonIds}
            onRowMenu={onRowMenu}
            line={line}
            height={height}
          />
        )}
      </tr>
    </RowContextMenu>
  );
}

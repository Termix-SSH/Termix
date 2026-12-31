import type React from "react";
import { TriangleDownIcon, TriangleUpIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { ColumnResizeHandle } from "./components/ColumnResizeHandle.tsx";
import type { ResizableColumns } from "./hooks/useResizableColumns";

type SortField = "name" | "modified" | "size";

const COLUMNS: {
  key: string;
  label: string;
  sort?: SortField;
  end?: boolean;
}[] = [
  { key: "modified", label: "fileManager.modified", sort: "modified" },
  { key: "owner", label: "fileManager.owner" },
  { key: "size", label: "fileManager.size", sort: "size", end: true },
  { key: "permissions", label: "fileManager.permissions", end: true },
];

/** The list view head row: sortable, resizable columns and a column menu. */
export function FileListHeadRow({
  t,
  columns,
  sortBy,
  sortOrder,
  onSortChange,
  onColumnMenu,
}: {
  t: (key: string) => string;
  columns: Pick<
    ResizableColumns,
    "gridTemplateColumns" | "isVisible" | "getHandleProps"
  >;
  sortBy?: string;
  sortOrder?: string;
  onSortChange?: (field: SortField) => void;
  onColumnMenu: (x: number, y: number) => void;
}) {
  const sortKeys = (e: React.KeyboardEvent, field: SortField) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    onSortChange?.(field);
  };
  const arrow = (field: SortField) =>
    sortBy === field &&
    (sortOrder === "asc" ? (
      <TriangleUpIcon className="size-icon shrink-0" />
    ) : (
      <TriangleDownIcon className="size-icon shrink-0" />
    ));
  const sorted = (field?: SortField) =>
    !field
      ? undefined
      : sortBy !== field
        ? ("none" as const)
        : sortOrder === "asc"
          ? ("ascending" as const)
          : ("descending" as const);
  const sortProps = (field?: SortField) =>
    field
      ? {
          role: "button",
          tabIndex: 0,
          onClick: () => onSortChange?.(field),
          onKeyDown: (e: React.KeyboardEvent) => sortKeys(e, field),
        }
      : {};

  return (
    <tr
      role="row"
      aria-rowindex={1}
      className="grid h-table-head items-center gap-2 px-3 text-small text-fg-dim"
      style={{ gridTemplateColumns: columns.gridTemplateColumns }}
      title={t("fileManager.columnsHint")}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onColumnMenu(e.clientX, e.clientY);
      }}
    >
      <th
        scope="col"
        role="columnheader"
        aria-sort={sorted("name")}
        className="min-w-0 text-start"
      >
        <button
          type="button"
          className="flex min-w-0 cursor-pointer items-center gap-1 hover:text-fg"
          {...sortProps("name")}
        >
          {t("fileManager.name")}
          {arrow("name")}
        </button>
      </th>
      {COLUMNS.filter((col) => columns.isVisible(col.key)).map((col) => (
        <th
          key={col.key}
          scope="col"
          role="columnheader"
          aria-sort={sorted(col.sort)}
          className="relative min-w-0"
        >
          <ColumnResizeHandle
            {...columns.getHandleProps(col.key)}
            label={t(col.label)}
          />
          <div
            className={cn(
              "flex min-w-0 items-center gap-1",
              col.end && "justify-end",
              col.sort && "cursor-pointer hover:text-fg",
            )}
            {...sortProps(col.sort)}
          >
            <span className="truncate">{t(col.label)}</span>
            {col.sort && arrow(col.sort)}
          </div>
        </th>
      ))}
    </tr>
  );
}

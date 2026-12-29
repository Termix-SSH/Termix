import { fieldClass } from "@/components/control-styles";
import { kit } from "@/components/kit-looks";
import { cn } from "@/lib/utils";
import { ColumnVisibilityMenu } from "./components/ColumnVisibilityMenu.tsx";
import type { EntryFor } from "./file-entry";
import {
  CreateIntentListItem,
  DirSize,
  type FileManagerGridProps,
} from "./file-grid-parts";
import { getFileIcon } from "./file-icons";
import { FileListHeadRow } from "./file-list-head.tsx";
import { formatFileSize } from "./file-manager-utils.ts";
import type { gridRowIds } from "./grid-active";
import type { FileItem } from "./host-types";
import type { useGridLayout } from "./useGridLayout";

interface ListViewProps {
  props: FileManagerGridProps;
  layout: ReturnType<typeof useGridLayout>;
  entryFor: EntryFor;
  rowIds: ReturnType<typeof gridRowIds>;
  parent: React.ReactNode;
}

type Translate = (key: string) => string;

function ListName({
  file,
  t,
}: {
  file: FileItem;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  return (
    <span className="font-strong truncate" title={file.name}>
      {file.name}
      {file.type === "link" && file.linkTarget && (
        <span
          className={cn(
            "ms-1 normal-case font-normal",
            file.linkBroken ? "text-error" : "text-link",
          )}
          title={
            file.linkBroken
              ? t("fileManager.links.brokenLink", { target: file.linkTarget })
              : undefined
          }
        >
          → {file.linkTarget}
          {file.linkBroken && ` (${t("fileManager.links.brokenShort")})`}
        </span>
      )}
    </span>
  );
}

function sizeCell(file: FileItem, folderSize: React.ReactNode) {
  if (file.type === "directory") return folderSize;
  return file.type === "file" && typeof file.size === "number"
    ? formatFileSize(file.size)
    : "-";
}

/** The optional columns after the name. */
function ListColumns({
  file,
  props,
  layout,
}: {
  file: FileItem;
  props: FileManagerGridProps;
  layout: ReturnType<typeof useGridLayout>;
}) {
  const owner = file.owner
    ? `${file.owner}${file.group ? `:${file.group}` : ""}`
    : "-";
  const columns = [
    ["modified", "", file.modified || "-"],
    ["owner", "", owner],
    [
      "size",
      "text-end tabular-nums",
      sizeCell(file, <DirSize v={props.dirSizes?.[file.path]} />),
    ],
    ["permissions", "text-end font-mono", file.permissions || "-"],
  ] as const;
  return (
    <>
      {columns.map(
        ([key, look, value]) =>
          layout.listColumns.isVisible(key) && (
            <td
              key={key}
              role="gridcell"
              className={cn(
                "text-small text-fg-dim pointer-events-none truncate",
                look,
              )}
            >
              {value}
            </td>
          ),
      )}
    </>
  );
}

function FileRow({
  file,
  index,
  view,
}: {
  file: FileItem;
  index: number;
  view: Omit<ListViewProps, "parent">;
}) {
  const { props, layout, rowIds } = view;
  const { compact, listColumns } = layout;
  const t = layout.t as Translate;
  const entry = view.entryFor(file);
  return (
    <tr
      id={rowIds.cell(index)}
      role="row"
      aria-rowindex={index + 2}
      data-index={index}
      aria-selected={entry.selected}
      style={{
        gridTemplateColumns: entry.editing
          ? "minmax(0, 1fr)"
          : listColumns.gridTemplateColumns,
      }}
      className={cn(
        "grid h-row gap-2 px-3 items-center cursor-pointer select-none text-normal",
        entry.selected ? kit.selected : kit.hover,
        entry.active && kit.gridActive,
        entry.dropTarget && kit.selected,
        (entry.dragged || entry.deleting) && "opacity-50",
        entry.deleting && "pointer-events-none",
      )}
      {...entry.handlers}
    >
      <td
        role="gridcell"
        className={cn(
          "flex items-center overflow-hidden pointer-events-none",
          compact ? "gap-2" : "gap-3",
          entry.editing && "col-span-full",
        )}
      >
        <div className="shrink-0">
          {file.type === "directory" && (
            <span className="sr-only">{t("fileManager.type_directory")}</span>
          )}
          {getFileIcon(file, "list", compact)}
        </div>
        {entry.editing ? (
          <input
            {...entry.renameInput}
            className={cn(
              `flex-1 min-w-0 px-2 py-0 text-small rounded-control outline-none pointer-events-auto select-text ${fieldClass}`,
              compact ? "h-icon" : "h-6",
            )}
          />
        ) : (
          <ListName file={file} t={layout.t} />
        )}
      </td>
      {!entry.editing && (
        <ListColumns file={file} props={props} layout={layout} />
      )}
    </tr>
  );
}

/** Empty space that stands in for the rows above or below the view. */
function Spacer({ height }: { height: number }) {
  return (
    <tr aria-hidden style={{ height }}>
      <td />
    </tr>
  );
}

/** The folder as a table. Only the rows in view are in the page. */
export function FileListView({
  props,
  layout,
  entryFor,
  rowIds,
  parent,
}: ListViewProps) {
  const { files, createIntent } = props;
  const { t, listColumns, listVirtualizer, columnMenu } = layout;
  const rows = listVirtualizer.getVirtualItems();
  return (
    <>
      <table
        className="block w-full"
        // The scroll box around it is the grid, as it holds the focus.
        role={files.length ? "presentation" : undefined}
        aria-label={files.length ? undefined : t("nav.files")}
      >
        <thead
          role="rowgroup"
          className={`block sticky top-0 z-10 ${kit.content}`}
        >
          <FileListHeadRow
            t={t}
            columns={listColumns}
            sortBy={props.sortBy}
            sortOrder={props.sortOrder}
            onSortChange={props.onSortChange}
            onColumnMenu={(x, y) =>
              layout.setColumnMenu({ x, y, visible: true })
            }
          />
        </thead>
        <tbody role="rowgroup" className="block">
          {parent && (
            <tr role="row" className="block">
              <td role="gridcell" className="block">
                {parent}
              </td>
            </tr>
          )}
          {createIntent && (
            <tr role="row" className="block">
              <td role="gridcell" className="block">
                <CreateIntentListItem
                  intent={createIntent}
                  onConfirm={props.onConfirmCreate}
                  onCancel={props.onCancelCreate}
                  gridTemplateColumns={listColumns.gridTemplateColumns}
                />
              </td>
            </tr>
          )}
          <Spacer height={rows[0]?.start ?? 0} />
          {rows.map((vItem) => {
            const file = files[vItem.index];
            return file ? (
              <FileRow
                key={vItem.key}
                file={file}
                index={vItem.index}
                view={{ props, layout, entryFor, rowIds }}
              />
            ) : null;
          })}
          <Spacer
            height={Math.max(
              0,
              listVirtualizer.getTotalSize() - (rows.at(-1)?.end ?? 0),
            )}
          />
        </tbody>
      </table>
      <ColumnVisibilityMenu
        x={columnMenu.x}
        y={columnMenu.y}
        isVisible={columnMenu.visible}
        columns={listColumns}
        onClose={layout.closeColumnMenu}
      />
    </>
  );
}

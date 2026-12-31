import { fieldClass } from "@/components/control-styles";
import { kit } from "@/components/kit-looks";
import { cn } from "@/lib/utils";
import type { EntryFor } from "./file-entry";
import {
  CreateIntentGridItem,
  type FileManagerGridProps,
} from "./file-grid-parts";
import { formatFileSize } from "./file-manager-utils.ts";
import { GridFileIcon } from "./file-thumbnails";
import type { gridRowIds } from "./grid-active";
import type { FileItem } from "./host-types";
import type { useGridLayout } from "./useGridLayout";

interface IconViewProps {
  props: FileManagerGridProps;
  layout: ReturnType<typeof useGridLayout>;
  entryFor: EntryFor;
  rowIds: ReturnType<typeof gridRowIds>;
  onFileHover: (file: FileItem) => void;
  parent: React.ReactNode;
}

function TileDetail({
  file,
  props,
  t,
}: {
  file: FileItem;
  props: FileManagerGridProps;
  t: (key: string, options?: Record<string, unknown>) => string;
}) {
  const folderSize = props.dirSizes?.[file.path];
  const size = file.type === "directory" ? folderSize : file.size;
  if (file.type === "link")
    return file.linkTarget ? (
      <p
        className={cn(
          "text-small mt-0 truncate w-full text-center",
          file.linkBroken ? "text-error" : "text-link",
        )}
        title={
          file.linkBroken
            ? t("fileManager.links.brokenLink", { target: file.linkTarget })
            : file.linkTarget
        }
      >
        → {file.linkTarget}
      </p>
    ) : null;
  return typeof size === "number" ? (
    <p className="text-small font-strong text-fg-dim mt-0">
      {formatFileSize(size)}
    </p>
  ) : null;
}

function FileTile({
  file,
  id,
  view,
  onFileHover,
}: {
  file: FileItem;
  id: string;
  view: Pick<IconViewProps, "props" | "layout" | "entryFor">;
  onFileHover: (file: FileItem) => void;
}) {
  const { props, layout } = view;
  const { t, compact } = layout;
  const entry = view.entryFor(file);
  return (
    <div
      id={id}
      role="gridcell"
      aria-selected={entry.selected}
      className={cn(
        `group flex flex-col items-center overflow-hidden rounded-card cursor-pointer select-none ${kit.hoverFill} ${kit.lineBox} ${kit.hover}`,
        compact ? "p-1" : "p-2",
        entry.selected &&
          `${kit.selected} ${kit.pickedColor} ${kit.hoverSelected}`,
        entry.active && kit.gridActive,
        entry.dropTarget && `${kit.selected} ${kit.dropBox} ${kit.pickedColor}`,
        entry.dragged && "opacity-50",
        entry.deleting && "opacity-40 pointer-events-none",
      )}
      title={file.name}
      {...entry.handlers}
      onMouseEnter={() => {
        entry.handlers.onMouseEnter();
        if (file.type !== "directory") onFileHover(file);
      }}
    >
      <div
        className={cn(
          "relative pointer-events-none",
          compact ? "mb-1" : "mb-2",
        )}
      >
        {file.type === "directory" && (
          <span className="sr-only">{t("fileManager.type_directory")}</span>
        )}
        <GridFileIcon
          file={file}
          compact={compact}
          thumbnails={props.thumbnails}
        />
      </div>
      <div className="w-full flex flex-col items-center pointer-events-none">
        {entry.editing ? (
          <input
            {...entry.renameInput}
            className={`max-w-compact-list min-w-touch w-fit px-2 py-1 text-small rounded-control outline-none text-center pointer-events-auto select-text ${fieldClass}`}
          />
        ) : (
          <p
            className="font-strong text-center truncate w-full px-1 text-small"
            title={file.name}
          >
            {file.name}
          </p>
        )}
        <TileDetail file={file} props={props} t={t} />
      </div>
    </div>
  );
}

/** The folder as tiles. Only the rows in view are in the page. */
export function FileIconView({
  props,
  layout,
  entryFor,
  rowIds,
  onFileHover,
  parent,
}: IconViewProps) {
  const { files, createIntent } = props;
  const { compact, gridCols, gridVirtualizer, GRID_ROW_H, GRID_GAP } = layout;
  const gap = compact ? "gap-2" : "gap-3";
  const columns = `repeat(${gridCols}, minmax(0, 1fr))`;
  return (
    <div className={cn("flex flex-col", gap)}>
      {parent && (
        <div role="row">
          <div role="gridcell" className="grid">
            {parent}
          </div>
        </div>
      )}
      {createIntent && (
        <div
          role={files.length ? "row" : undefined}
          className={cn("grid", gap)}
          style={{ gridTemplateColumns: columns }}
        >
          <CreateIntentGridItem
            intent={createIntent}
            onConfirm={props.onConfirmCreate}
            onCancel={props.onCancelCreate}
          />
        </div>
      )}
      <div
        className="relative w-full"
        style={{ height: gridVirtualizer.getTotalSize() }}
      >
        {gridVirtualizer.getVirtualItems().map((vRow) => {
          const start = vRow.index * gridCols;
          return (
            <div
              key={vRow.key}
              data-index={vRow.index}
              className="absolute top-0 inset-s-0 w-full"
              style={{
                height: GRID_ROW_H,
                transform: `translateY(${vRow.start}px)`,
              }}
            >
              <div
                role="row"
                aria-rowindex={vRow.index + 1}
                className={cn("grid", gap)}
                style={{
                  gridTemplateColumns: columns,
                  gridAutoRows: GRID_ROW_H - GRID_GAP,
                }}
              >
                {files.slice(start, start + gridCols).map((file, column) => (
                  <FileTile
                    key={file.path}
                    file={file}
                    id={rowIds.cell(start + column)}
                    view={{ props, layout, entryFor }}
                    onFileHover={onFileHover}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

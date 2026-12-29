import { cn } from "@/lib/utils";
import { Pane } from "@/components/pane";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import { useId } from "react";
import { gridRowIds, keyboardMenuPoint, useFocusBack } from "./grid-active";
import { fileEntries } from "./file-entry";
import type { FileManagerGridProps } from "./file-grid-parts";
import {
  DragBadge,
  DropHint,
  EmptyFolder,
  ParentEntry,
} from "./file-grid-states";
import { FileIconView } from "./file-icon-view";
import { FileListView } from "./file-list-view";
import { useGridDrag } from "./useGridDrag";
import { useGridKeyboard } from "./useGridKeyboard";
import { useGridLayout } from "./useGridLayout";
import { useGridRename } from "./useGridRename";
import { useGridSelection } from "./useGridSelection";
import { kit } from "@/components/kit-looks";

export function FileManagerGrid(props: FileManagerGridProps) {
  const layout = useGridLayout(props);
  const rename = useGridRename(props, layout);
  const drag = useGridDrag(props, layout);
  const selection = useGridSelection(props, layout);
  const activePath = useGridKeyboard(props, layout);
  const {
    files,
    footerStatus,
    availableSpace,
    selectedFiles,
    onFileIntent,
    onContextMenu,
    viewMode = "grid",
    editingFile,
    createIntent,
  } = props;
  const {
    dragState,
    t,
    compact,
    gridRef,
    clickingFileRef,
    selectedDirectory,
    gridCols,
    gridVirtualizer,
    listVirtualizer,
  } = layout;
  const {
    handleGridClick,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    isSelecting,
    selectionRect,
  } = selection;
  const entryFor = fileEntries({
    props,
    layout,
    drag,
    selection,
    rename,
    activePath,
  });

  const cellId = useId();
  const rowIds = gridRowIds(cellId, viewMode === "list" ? 1 : gridCols);
  const activeIndex = activePath
    ? files.findIndex((file) => file.path === activePath)
    : -1;
  const shown = (
    viewMode === "list" ? listVirtualizer : gridVirtualizer
  ).getVirtualItems();
  const activeShown =
    activeIndex >= 0 &&
    shown.some((item) => item.index === rowIds.row(activeIndex));
  useFocusBack(gridRef, !!editingFile || !!createIntent);

  const parent =
    props.parentPath && props.onNavigateUp ? (
      <ParentEntry props={{ ...props, viewMode }} layout={layout} drag={drag} />
    ) : null;
  const view = { props, layout, entryFor, rowIds, parent };

  const counts = (
    <>
      <span>{t("transfer.itemsSummary", { count: files.length })}</span>
      {selectedFiles.length > 0 && (
        <span>
          {selectedFiles.length} {t("fileManager.selected")}
        </span>
      )}
      {availableSpace && (
        <span>{t("frame.spaceFree", { size: availableSpace })}</span>
      )}
      {footerStatus}
    </>
  );
  return (
    <div
      className={`h-full flex flex-col overflow-hidden relative ${kit.content}`}
    >
      <div className="flex-1 relative overflow-hidden">
        <div
          {...selection.touchSelection}
          ref={gridRef}
          className={cn(
            "absolute inset-0 overflow-y-auto thin-scrollbar",
            viewMode === "grid" && (compact ? "p-2" : "p-3"),
            (dragState.type === "external" || dragState.type === "local") &&
              `${kit.hoverFill} ${kit.dropBox} ${kit.pickedColor}`,
          )}
          onClick={handleGridClick}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onDragEnter={drag.handleDragEnter}
          onDragLeave={drag.handleDragLeave}
          onDragOver={drag.handleDragOver}
          onDrop={drag.handleDrop}
          onWheel={drag.handleWheel}
          onContextMenu={(e) => {
            const at =
              activeShown && keyboardMenuPoint(e, rowIds.cell(activeIndex));
            if (at) onContextMenu?.(at, files[activeIndex]);
            else onContextMenu?.(e);
          }}
          role={files.length ? "grid" : "group"}
          aria-label={t("nav.files")}
          {...(files.length > 0 && {
            "aria-multiselectable": true,
            "aria-rowcount":
              viewMode === "list"
                ? files.length + 1
                : Math.ceil(files.length / gridCols),
            "aria-activedescendant": activeShown
              ? rowIds.cell(activeIndex)
              : undefined,
          })}
          onFocus={(e) => {
            if (
              e.target === e.currentTarget &&
              !clickingFileRef.current &&
              selectedDirectory
            )
              onFileIntent?.(selectedDirectory);
          }}
          tabIndex={0}
        >
          {files.length === 0 && !createIntent ? (
            <div className="h-full flex flex-col">
              {parent}
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-fg-dim select-none pointer-events-none">
                <EmptyFolder props={props} t={t} />
              </div>
            </div>
          ) : viewMode === "grid" ? (
            <FileIconView {...view} onFileHover={drag.prefetchFor} />
          ) : (
            <FileListView {...view} />
          )}

          {isSelecting && selectionRect && (
            <div
              className={`absolute pointer-events-none z-50 ${kit.selected} ${kit.pickedBox}`}
              style={{
                left: selectionRect.x,
                top: selectionRect.y,
                width: selectionRect.width,
                height: selectionRect.height,
              }}
            />
          )}
        </div>

        {/* Outside the scroll box, or it would scroll away with the list. */}
        <DropHint layout={layout} />
      </div>

      <ToolStatus
        fallback={
          <Pane
            edge="top"
            className="flex shrink-0 items-center justify-between px-3 py-1"
          >
            {counts}
          </Pane>
        }
      >
        {counts}
      </ToolStatus>

      <DragBadge layout={layout} />
    </div>
  );
}

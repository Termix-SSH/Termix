import { fieldClass } from "@/components/control-styles";
import { LoadingState } from "@/components/loading-state";
import { cn } from "@/lib/utils";
import { Pane } from "@/components/pane";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import {
  ArrowSwitchIcon,
  ArrowUpLeftIcon,
  DownloadIcon,
  FileDirectoryIcon,
  GitCompareIcon,
  UploadIcon,
} from "@/components/icons";
import React, { useId } from "react";
import { createPortal } from "react-dom";
import { gridRowIds, keyboardMenuPoint, useFocusBack } from "./grid-active";
import { FileListHeadRow } from "./file-list-head.tsx";
import { ColumnVisibilityMenu } from "./components/ColumnVisibilityMenu.tsx";
import {
  CreateIntentGridItem,
  CreateIntentListItem,
  DirSize,
  type FileManagerGridProps,
} from "./file-grid-parts";
import { getFileIcon } from "@/features/file-manager/file-icons";
import { GridFileIcon } from "./file-thumbnails";
import { formatFileSize } from "./file-manager-utils.ts";
import type { FileItem } from "./host-types";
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
    isLoading,
    listError,
    searchQuery,
    selectedFiles,
    deletingPaths,
    onFileIntent,
    onDirectoryHover,
    onDirectoryLeave,
    onContextMenu,
    viewMode = "grid",
    editingFile,
    dirSizes,
    createIntent,
    onConfirmCreate,
    onCancelCreate,
    sortBy,
    sortOrder,
    onSortChange,
    parentPath,
    onNavigateUp,
    thumbnails,
  } = props;
  const {
    dragState,
    t,
    listColumns,
    compact,
    gridRef,
    clickingFileRef,
    selectedDirectory,
    gridCols,
    gridVirtualizer,
    GRID_ROW_H,
    GRID_GAP,
    selectedPaths,
    dragPaths,
    editingName,
    setEditingName,
    setColumnMenu,
    columnMenu,
    closeColumnMenu,
    listVirtualizer,
  } = layout;
  const {
    handleFileDragOver,
    handleFileDragLeave,
    handleFileDrop,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleWheel,
    prefetchFor,
    handleFileDragStart,
    handleFileDragEnd,
  } = drag;
  const {
    handleGridClick,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleFileClick,
    isSelecting,
    selectionRect,
  } = selection;
  const { editInputRef, handleEditKeyDown, handleEditConfirm } = rename;

  // Pinned ".." entry (Termius-style). Behaves as a directory drop target
  // for internal moves and local-pane uploads, and navigates up on open.
  const parentEntry: FileItem | null =
    parentPath && onNavigateUp
      ? { name: "..", path: parentPath, type: "directory" }
      : null;
  const isParentTarget =
    !!parentEntry && dragState.target?.path === parentEntry.path;

  const parentEntryHandlers = parentEntry
    ? {
        onClick: (e: React.MouseEvent) => {
          e.stopPropagation();
          onNavigateUp?.();
        },
        onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
        onContextMenu: (e: React.MouseEvent) => {
          e.preventDefault();
          e.stopPropagation();
        },
        onDragOver: (e: React.DragEvent) => handleFileDragOver(e, parentEntry),
        onDragLeave: (e: React.DragEvent) =>
          handleFileDragLeave(e, parentEntry),
        onDrop: (e: React.DragEvent) => handleFileDrop(e, parentEntry),
      }
    : null;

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

  const parentListRow =
    parentEntry && parentEntryHandlers ? (
      <button
        type="button"
        data-parent-entry
        title={t("fileManager.goToParentFolder")}
        aria-label={t("fileManager.goToParentFolder")}
        style={{ gridTemplateColumns: listColumns.gridTemplateColumns }}
        className={cn(
          `grid h-row w-full gap-2 px-3 items-center text-start cursor-pointer select-none text-normal ${kit.hover}`,
          isParentTarget && `${kit.selected} ${kit.dropBox} ${kit.pickedColor}`,
        )}
        {...parentEntryHandlers}
      >
        <div className="flex items-center gap-3 overflow-hidden pointer-events-none">
          <div className="shrink-0">
            <ArrowUpLeftIcon className="size-4 text-fg-dim" />
          </div>
          <span className="font-strong text-fg-dim">..</span>
        </div>
      </button>
    ) : null;

  const parentGridStrip =
    parentEntry && parentEntryHandlers ? (
      <button
        type="button"
        data-parent-entry
        title={t("fileManager.goToParentFolder")}
        aria-label={t("fileManager.goToParentFolder")}
        className={cn(
          `flex items-center gap-2 rounded-control cursor-pointer select-none text-small ${kit.hover}`,
          compact ? "-mx-2 -mt-2 px-2 py-1" : "-mx-3 -mt-3 px-3 py-1",
          isParentTarget && `${kit.selected} ${kit.dropBox} ${kit.pickedColor}`,
        )}
        {...parentEntryHandlers}
      >
        <ArrowUpLeftIcon className="size-icon text-fg-dim pointer-events-none" />
        <span className="font-strong text-fg-dim pointer-events-none">..</span>
      </button>
    ) : null;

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
          onDragEnter={handleDragEnter}
          onDragLeave={handleDragLeave}
          onDragOver={handleDragOver}
          onDrop={handleDrop}
          onWheel={handleWheel}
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
              {viewMode === "grid" ? parentGridStrip : parentListRow}
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-fg-dim select-none pointer-events-none">
                {isLoading ? (
                  <LoadingState label={t("common.loading")} />
                ) : listError && !searchQuery ? (
                  <div
                    role="alert"
                    className="flex max-w-dialog flex-col items-center gap-1 px-4 text-center"
                  >
                    <FileDirectoryIcon className="size-control text-fg-dim" />
                    <span className="text-small font-strong text-fg">
                      {t("fileManager.failedToLoadDirectory")}
                    </span>
                    <span className="text-small break-words select-text">
                      {listError}
                    </span>
                  </div>
                ) : (
                  <>
                    <FileDirectoryIcon className="size-control text-fg-dim" />
                    <span className="text-small">
                      {searchQuery
                        ? t("fileManager.noSearchResults", {
                            query: searchQuery,
                            // React already escapes the text.
                            interpolation: { escapeValue: false },
                          })
                        : t("fileManager.emptyFolder")}
                    </span>
                  </>
                )}
              </div>
            </div>
          ) : viewMode === "grid" ? (
            <div className={cn("flex flex-col", compact ? "gap-2" : "gap-3")}>
              {parentGridStrip && (
                <div role="row">
                  <div role="gridcell" className="grid">
                    {parentGridStrip}
                  </div>
                </div>
              )}
              {createIntent && (
                <div
                  role={files.length ? "row" : undefined}
                  className={cn("grid", compact ? "gap-2" : "gap-3")}
                  style={{
                    gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                  }}
                >
                  <CreateIntentGridItem
                    intent={createIntent}
                    onConfirm={onConfirmCreate}
                    onCancel={onCancelCreate}
                  />
                </div>
              )}
              <div
                className="relative w-full"
                style={{ height: gridVirtualizer.getTotalSize() }}
              >
                {gridVirtualizer.getVirtualItems().map((vRow) => {
                  const start = vRow.index * gridCols;
                  const rowFiles = files.slice(start, start + gridCols);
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
                        className={cn("grid", compact ? "gap-2" : "gap-3")}
                        style={{
                          gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                          gridAutoRows: GRID_ROW_H - GRID_GAP,
                        }}
                      >
                        {rowFiles.map((file, column) => {
                          const isSelected = selectedPaths.has(file.path);
                          return (
                            <div
                              key={file.path}
                              id={rowIds.cell(start + column)}
                              role="gridcell"
                              aria-selected={isSelected}
                              data-file-path={file.path}
                              // A row being renamed can't drag, so the mouse selects text.
                              draggable={editingFile?.path !== file.path}
                              className={cn(
                                `group flex flex-col items-center overflow-hidden rounded-card cursor-pointer select-none ${kit.hoverFill} ${kit.lineBox} ${kit.hover}`,
                                compact ? "p-1" : "p-2",
                                isSelected &&
                                  `${kit.selected} ${kit.pickedColor} ${kit.hoverSelected}`,
                                file.path === activePath && kit.gridActive,
                                dragState.target?.path === file.path &&
                                  `${kit.selected} ${kit.dropBox} ${kit.pickedColor}`,
                                dragPaths.has(file.path) && "opacity-50",
                                deletingPaths?.has(file.path) &&
                                  "opacity-40 pointer-events-none",
                              )}
                              title={file.name}
                              onMouseDown={() => prefetchFor(file)}
                              onClick={(e) => handleFileClick(file, e)}
                              onMouseEnter={() => {
                                if (file.type === "directory")
                                  onDirectoryHover?.(file);
                                else prefetchFor(file);
                              }}
                              onMouseLeave={() =>
                                file.type === "directory" &&
                                onDirectoryLeave?.(file)
                              }
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onContextMenu?.(e, file);
                              }}
                              onDragStart={(e) => handleFileDragStart(e, file)}
                              onDragOver={(e) => handleFileDragOver(e, file)}
                              onDragLeave={(e) => handleFileDragLeave(e, file)}
                              onDrop={(e) => handleFileDrop(e, file)}
                              onDragEnd={handleFileDragEnd}
                            >
                              <div
                                className={cn(
                                  "relative pointer-events-none",
                                  compact ? "mb-1" : "mb-2",
                                )}
                              >
                                {file.type === "directory" && (
                                  <span className="sr-only">
                                    {t("fileManager.type_directory")}
                                  </span>
                                )}
                                <GridFileIcon
                                  file={file}
                                  compact={compact}
                                  thumbnails={thumbnails}
                                />
                              </div>
                              <div className="w-full flex flex-col items-center pointer-events-none">
                                {editingFile?.path === file.path ? (
                                  <input
                                    ref={editInputRef}
                                    type="text"
                                    aria-label={t("fileManager.newNameFor", {
                                      name: file.name,
                                    })}
                                    value={editingName}
                                    onChange={(e) =>
                                      setEditingName(e.target.value)
                                    }
                                    onKeyDown={handleEditKeyDown}
                                    onBlur={handleEditConfirm}
                                    className={`max-w-compact-list min-w-touch w-fit px-2 py-1 text-small rounded-control outline-none text-center pointer-events-auto select-text ${fieldClass}`}
                                    onClick={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                  />
                                ) : (
                                  <p
                                    className="font-strong text-center truncate w-full px-1 text-small"
                                    title={file.name}
                                  >
                                    {file.name}
                                  </p>
                                )}
                                {file.type === "file" &&
                                  file.size !== undefined &&
                                  file.size !== null && (
                                    <p className="text-small font-strong text-fg-dim mt-0">
                                      {formatFileSize(file.size)}
                                    </p>
                                  )}
                                {file.type === "directory" &&
                                  typeof dirSizes?.[file.path] === "number" && (
                                    <p className="text-small font-strong text-fg-dim mt-0">
                                      {formatFileSize(dirSizes[file.path]!)}
                                    </p>
                                  )}
                                {file.type === "link" && file.linkTarget && (
                                  <p
                                    className={cn(
                                      "text-small mt-0 truncate w-full text-center",
                                      file.linkBroken
                                        ? "text-error"
                                        : "text-link",
                                    )}
                                    title={
                                      file.linkBroken
                                        ? t("fileManager.links.brokenLink", {
                                            target: file.linkTarget,
                                          })
                                        : file.linkTarget
                                    }
                                  >
                                    → {file.linkTarget}
                                  </p>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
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
                    sortBy={sortBy}
                    sortOrder={sortOrder}
                    onSortChange={onSortChange}
                    onColumnMenu={(x, y) =>
                      setColumnMenu({ x, y, visible: true })
                    }
                  />
                </thead>
                <tbody role="rowgroup" className="block">
                  {parentListRow && (
                    <tr role="row" className="block">
                      <td role="gridcell" className="block">
                        {parentListRow}
                      </td>
                    </tr>
                  )}
                  {createIntent && (
                    <tr role="row" className="block">
                      <td role="gridcell" className="block">
                        <CreateIntentListItem
                          intent={createIntent}
                          onConfirm={onConfirmCreate}
                          onCancel={onCancelCreate}
                          gridTemplateColumns={listColumns.gridTemplateColumns}
                        />
                      </td>
                    </tr>
                  )}
                  <tr
                    aria-hidden
                    style={{
                      height: listVirtualizer.getVirtualItems()[0]?.start ?? 0,
                    }}
                  >
                    <td />
                  </tr>
                  {listVirtualizer.getVirtualItems().map((vItem) => {
                    const file = files[vItem.index];
                    if (!file) return null;
                    const isSelected = selectedPaths.has(file.path);
                    const isEditing = editingFile?.path === file.path;
                    return (
                      <tr
                        key={vItem.key}
                        id={rowIds.cell(vItem.index)}
                        role="row"
                        aria-rowindex={vItem.index + 2}
                        data-index={vItem.index}
                        aria-selected={isSelected}
                        data-file-path={file.path}
                        draggable={!isEditing}
                        style={{
                          gridTemplateColumns: isEditing
                            ? "minmax(0, 1fr)"
                            : listColumns.gridTemplateColumns,
                        }}
                        className={cn(
                          "grid h-row gap-2 px-3 items-center cursor-pointer select-none text-normal",
                          isSelected ? kit.selected : kit.hover,
                          file.path === activePath && kit.gridActive,
                          dragState.target?.path === file.path && kit.selected,
                          (dragPaths.has(file.path) ||
                            deletingPaths?.has(file.path)) &&
                            "opacity-50",
                          deletingPaths?.has(file.path) &&
                            "pointer-events-none",
                        )}
                        onMouseDown={() => prefetchFor(file)}
                        onClick={(e) => handleFileClick(file, e)}
                        onMouseEnter={() =>
                          file.type === "directory" && onDirectoryHover?.(file)
                        }
                        onMouseLeave={() =>
                          file.type === "directory" && onDirectoryLeave?.(file)
                        }
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onContextMenu?.(e, file);
                        }}
                        onDragStart={(e) => handleFileDragStart(e, file)}
                        onDragOver={(e) => handleFileDragOver(e, file)}
                        onDragLeave={(e) => handleFileDragLeave(e, file)}
                        onDrop={(e) => handleFileDrop(e, file)}
                        onDragEnd={handleFileDragEnd}
                      >
                        <td
                          role="gridcell"
                          className={cn(
                            "flex items-center overflow-hidden pointer-events-none",
                            compact ? "gap-2" : "gap-3",
                            isEditing && "col-span-full",
                          )}
                        >
                          <div className="shrink-0">
                            {file.type === "directory" && (
                              <span className="sr-only">
                                {t("fileManager.type_directory")}
                              </span>
                            )}
                            {getFileIcon(file, viewMode, compact)}
                          </div>
                          {isEditing ? (
                            <input
                              ref={editInputRef}
                              type="text"
                              aria-label={t("fileManager.newNameFor", {
                                name: file.name,
                              })}
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={handleEditKeyDown}
                              onBlur={handleEditConfirm}
                              className={cn(
                                `flex-1 min-w-0 px-2 py-0 text-small rounded-control outline-none pointer-events-auto select-text ${fieldClass}`,
                                compact ? "h-icon" : "h-6",
                              )}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                            />
                          ) : (
                            <span
                              className="font-strong truncate"
                              title={file.name}
                            >
                              {file.name}
                              {file.type === "link" && file.linkTarget && (
                                <span
                                  className={cn(
                                    "ms-1 normal-case font-normal",
                                    file.linkBroken
                                      ? "text-error"
                                      : "text-link",
                                  )}
                                  title={
                                    file.linkBroken
                                      ? t("fileManager.links.brokenLink", {
                                          target: file.linkTarget,
                                        })
                                      : undefined
                                  }
                                >
                                  → {file.linkTarget}
                                  {file.linkBroken &&
                                    ` (${t("fileManager.links.brokenShort")})`}
                                </span>
                              )}
                            </span>
                          )}
                        </td>

                        {!isEditing && listColumns.isVisible("modified") && (
                          <td
                            role="gridcell"
                            className="text-small text-fg-dim pointer-events-none truncate"
                          >
                            {file.modified || "-"}
                          </td>
                        )}

                        {!isEditing && listColumns.isVisible("owner") && (
                          <td
                            role="gridcell"
                            className="text-small text-fg-dim truncate pointer-events-none"
                          >
                            {file.owner
                              ? `${file.owner}${file.group ? `:${file.group}` : ""}`
                              : "-"}
                          </td>
                        )}

                        {!isEditing && listColumns.isVisible("size") && (
                          <td
                            role="gridcell"
                            className="text-small text-end text-fg-dim tabular-nums pointer-events-none truncate"
                          >
                            {file.type === "file" &&
                            file.size !== undefined &&
                            file.size !== null ? (
                              formatFileSize(file.size)
                            ) : file.type === "directory" ? (
                              <DirSize v={dirSizes?.[file.path]} />
                            ) : (
                              "-"
                            )}
                          </td>
                        )}

                        {!isEditing && listColumns.isVisible("permissions") && (
                          <td
                            role="gridcell"
                            className="text-small text-end font-mono text-fg-dim pointer-events-none truncate"
                          >
                            {file.permissions || "-"}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  <tr
                    aria-hidden
                    style={{
                      height: Math.max(
                        0,
                        listVirtualizer.getTotalSize() -
                          (listVirtualizer.getVirtualItems().at(-1)?.end ?? 0),
                      ),
                    }}
                  >
                    <td />
                  </tr>
                </tbody>
              </table>
              <ColumnVisibilityMenu
                x={columnMenu.x}
                y={columnMenu.y}
                isVisible={columnMenu.visible}
                columns={listColumns}
                onClose={closeColumnMenu}
              />
            </>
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

        {/* Sibling of the scroll container, not a child: an absolutely
            positioned child of a scroll container scrolls away with the
            content, so the hint would land above the viewport whenever the
            list is scrolled down. */}
        {(dragState.type === "external" ||
          (dragState.type === "local" && !dragState.target)) && (
          <div
            className={`absolute inset-0 flex items-center justify-center z-10 pointer-events-none ${kit.hoverFill}`}
          >
            <div
              className={`text-center p-6 flex flex-col items-center gap-4 ${kit.hoverFill} ${kit.pickedBox}`}
            >
              <UploadIcon className="size-touch text-accent" />
              <p className="text-small font-strong text-link">
                {dragState.type === "local"
                  ? t("fileManager.dropToUploadHere")
                  : t("fileManager.dragFilesToUpload")}
              </p>
            </div>
          </div>
        )}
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

      {dragState.type === "internal" &&
        (dragState.files.length > 0 || !!dragState.draggedFiles?.length) &&
        dragState.mousePosition &&
        createPortal(
          <div
            className="fixed pointer-events-none"
            style={{
              left: Math.min(
                Math.max(dragState.mousePosition.x + 40, 0),
                window.innerWidth - 300,
              ),
              top: Math.max(
                Math.min(
                  dragState.mousePosition.y - 80,
                  window.innerHeight - 100,
                ),
                0,
              ),
              zIndex: 999999,
            }}
          >
            <div
              className={`rounded-control px-3 py-2 flex items-center gap-2 ${kit.content} ${kit.floatShadow} ${kit.lineBox}`}
            >
              {(() => {
                const files =
                  dragState.files.length > 0
                    ? dragState.files
                    : dragState.draggedFiles || [];
                return dragState.target ? (
                  dragState.target.type === "directory" ? (
                    <>
                      <ArrowSwitchIcon className="size-icon text-accent" />
                      <span className="text-small font-strong text-fg">
                        {t("fileManager.moveTo", {
                          name: dragState.target.name,
                        })}
                      </span>
                    </>
                  ) : (
                    <>
                      <GitCompareIcon className="size-icon text-accent" />
                      <span className="text-small font-strong text-fg">
                        {t("fileManager.diffCompareWith", {
                          name: dragState.target.name,
                        })}
                      </span>
                    </>
                  )
                ) : (
                  <>
                    <DownloadIcon className="size-icon text-accent" />
                    <span className="text-small font-strong text-fg">
                      {t("fileManager.dragOutsideToDownload", {
                        count: files.length,
                      })}
                    </span>
                  </>
                );
              })()}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

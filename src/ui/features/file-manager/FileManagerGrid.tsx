import { LoadingState } from "@/components/loading-state";
import { cn } from "@/lib/utils";
import { ToolStatus } from "@/shell/frame/ToolStatus";
import {
  ArrowDown,
  ArrowUp,
  CornerLeftUp,
  Download,
  Folder,
  GitCompare,
  Move,
  Upload,
} from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { ColumnResizeHandle } from "./components/ColumnResizeHandle.tsx";
import { ColumnVisibilityMenu } from "./components/ColumnVisibilityMenu.tsx";
import {
  CreateIntentGridItem,
  CreateIntentListItem,
  DirSize,
  type FileManagerGridProps,
  getFileIcon,
} from "./file-grid-parts";
import { formatFileSize } from "./file-manager-utils.ts";
import type { FileItem } from "./host-types";
import { useGridDrag } from "./useGridDrag";
import { useGridKeyboard } from "./useGridKeyboard";
import { useGridLayout } from "./useGridLayout";
import { useGridRename } from "./useGridRename";
import { useGridSelection } from "./useGridSelection";
export function FileManagerGrid(props: FileManagerGridProps) {
  const layout = useGridLayout(props);
  const rename = useGridRename(props, layout);
  const drag = useGridDrag(props, layout);
  const selection = useGridSelection(props, layout);
  useGridKeyboard(props, layout);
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

  const sortKeyDown = (
    e: React.KeyboardEvent,
    field: "name" | "modified" | "size",
  ) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    onSortChange?.(field);
  };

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

  const parentListRow =
    parentEntry && parentEntryHandlers ? (
      <div
        data-parent-entry
        title={t("fileManager.goToParentFolder")}
        style={{ gridTemplateColumns: listColumns.gridTemplateColumns }}
        className={cn(
          "grid gap-2 items-center cursor-pointer border-l-2 border-transparent hover:bg-muted/50 rounded-none select-none transition-colors text-xs",
          compact ? "px-3 py-1" : "px-3 py-2",
          isParentTarget &&
            "bg-accent-brand/20 border-accent-brand border-dashed",
        )}
        {...parentEntryHandlers}
      >
        <div className="flex items-center gap-3 overflow-hidden pointer-events-none">
          <div className="shrink-0">
            <CornerLeftUp className="size-4 text-muted-foreground" />
          </div>
          <span className="font-medium text-muted-foreground">..</span>
        </div>
      </div>
    ) : null;

  const parentGridStrip =
    parentEntry && parentEntryHandlers ? (
      <div
        data-parent-entry
        title={t("fileManager.goToParentFolder")}
        className={cn(
          "flex items-center gap-2 rounded-none border border-transparent transition-colors cursor-pointer hover:bg-muted/50 select-none text-xs",
          compact ? "-mx-2 -mt-2 px-2 py-1" : "-mx-3 -mt-3 px-3 py-1.5",
          isParentTarget &&
            "bg-accent-brand/20 border-accent-brand border-dashed",
        )}
        {...parentEntryHandlers}
      >
        <CornerLeftUp className="size-3.5 text-muted-foreground pointer-events-none" />
        <span className="font-medium text-muted-foreground pointer-events-none">
          ..
        </span>
      </div>
    ) : null;

  const counts = (
    <>
      <span>
        {files.length} {t("fileManager.items")}
      </span>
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
    <div className="h-full flex flex-col bg-background overflow-hidden relative">
      <div className="flex-1 relative overflow-hidden">
        <div
          {...selection.touchSelection}
          ref={gridRef}
          className={cn(
            "absolute inset-0 overflow-y-auto thin-scrollbar",
            compact ? "p-2" : "p-3",
            (dragState.type === "external" || dragState.type === "local") &&
              "bg-muted/20 border-2 border-dashed border-accent",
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
          onContextMenu={(e) => onContextMenu?.(e)}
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
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-muted-foreground select-none pointer-events-none">
                {isLoading ? (
                  <LoadingState label={t("common.loading")} />
                ) : listError && !searchQuery ? (
                  <div
                    role="alert"
                    className="flex max-w-md flex-col items-center gap-1 px-4 text-center"
                  >
                    <Folder className="size-8 text-destructive/60" />
                    <span className="text-xs font-medium text-foreground">
                      {t("fileManager.failedToLoadDirectory")}
                    </span>
                    <span className="text-xs break-words select-text">
                      {listError}
                    </span>
                  </div>
                ) : (
                  <>
                    <Folder className="size-8 text-muted-foreground/30" />
                    <span className="text-xs">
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
              {parentGridStrip}
              {createIntent && (
                <div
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
                      className="absolute top-0 left-0 w-full"
                      style={{
                        height: GRID_ROW_H,
                        transform: `translateY(${vRow.start}px)`,
                      }}
                    >
                      <div
                        className={cn("grid", compact ? "gap-2" : "gap-3")}
                        style={{
                          gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))`,
                          gridAutoRows: GRID_ROW_H - GRID_GAP,
                        }}
                      >
                        {rowFiles.map((file) => {
                          const isSelected = selectedPaths.has(file.path);
                          return (
                            <div
                              key={file.path}
                              data-file-path={file.path}
                              // A row being renamed can't drag, so the mouse selects text.
                              draggable={editingFile?.path !== file.path}
                              className={cn(
                                "group flex flex-col items-center overflow-hidden rounded-none border border-border/40 bg-card/30 transition-colors cursor-pointer hover:bg-muted/50 hover:border-border select-none",
                                compact ? "p-1.5" : "p-2",
                                isSelected &&
                                  "bg-accent-brand/10 hover:bg-accent-brand/10 border-accent-brand/30",
                                dragState.target?.path === file.path &&
                                  "bg-accent-brand/20 border-accent-brand border-dashed",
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
                                {getFileIcon(file, viewMode, compact)}
                              </div>
                              <div className="w-full flex flex-col items-center pointer-events-none">
                                {editingFile?.path === file.path ? (
                                  <input
                                    ref={editInputRef}
                                    type="text"
                                    value={editingName}
                                    onChange={(e) =>
                                      setEditingName(e.target.value)
                                    }
                                    onKeyDown={handleEditKeyDown}
                                    onBlur={handleEditConfirm}
                                    className="max-w-[120px] min-w-[60px] w-fit border border-accent-brand/60 bg-card px-2 py-1 text-xs rounded-none outline-none focus:ring-1 focus:ring-accent-brand/50 text-center pointer-events-auto select-text"
                                    onClick={(e) => e.stopPropagation()}
                                    onMouseDown={(e) => e.stopPropagation()}
                                  />
                                ) : (
                                  <p
                                    className="font-medium text-center truncate w-full px-1 text-[11px]"
                                    title={file.name}
                                  >
                                    {file.name}
                                  </p>
                                )}
                                {file.type === "file" &&
                                  file.size !== undefined &&
                                  file.size !== null && (
                                    <p className="text-[10px] font-medium text-muted-foreground/60 mt-0.5">
                                      {formatFileSize(file.size)}
                                    </p>
                                  )}
                                {file.type === "directory" &&
                                  typeof dirSizes?.[file.path] === "number" && (
                                    <p className="text-[10px] font-medium text-muted-foreground/60 mt-0.5">
                                      {formatFileSize(dirSizes[file.path]!)}
                                    </p>
                                  )}
                                {file.type === "link" && file.linkTarget && (
                                  <p
                                    className="text-[10px] text-accent-brand mt-0.5 truncate w-full text-center"
                                    title={file.linkTarget}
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
                aria-label={t("nav.files")}
                aria-rowcount={files.length + 1}
              >
                <thead className="block sticky top-0 z-10 bg-content">
                  <tr
                    className="grid h-table-head items-center gap-2 px-3 text-small text-fg-dim"
                    style={{
                      gridTemplateColumns: listColumns.gridTemplateColumns,
                    }}
                    title={t("fileManager.columnsHint")}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setColumnMenu({
                        x: e.clientX,
                        y: e.clientY,
                        visible: true,
                      });
                    }}
                  >
                    <th scope="col" className="text-left min-w-0">
                      <button
                        className="flex items-center gap-1 cursor-pointer hover:text-fg  min-w-0"
                        role="button"
                        tabIndex={0}
                        onClick={() => onSortChange?.("name")}
                        onKeyDown={(e) => sortKeyDown(e, "name")}
                      >
                        {t("fileManager.name")}
                        {sortBy === "name" &&
                          (sortOrder === "asc" ? (
                            <ArrowUp className="size-3" />
                          ) : (
                            <ArrowDown className="size-3" />
                          ))}
                      </button>
                    </th>
                    {listColumns.isVisible("modified") && (
                      <th scope="col" className="min-w-0 relative">
                        <div
                          className="relative flex items-center gap-1 cursor-pointer hover:text-fg  min-w-0"
                          role="button"
                          tabIndex={0}
                          onClick={() => onSortChange?.("modified")}
                          onKeyDown={(e) => sortKeyDown(e, "modified")}
                        >
                          <ColumnResizeHandle
                            {...listColumns.getHandleProps("modified")}
                          />
                          <span className="truncate">
                            {t("fileManager.modified")}
                          </span>
                          {sortBy === "modified" &&
                            (sortOrder === "asc" ? (
                              <ArrowUp className="size-3" />
                            ) : (
                              <ArrowDown className="size-3" />
                            ))}
                        </div>
                      </th>
                    )}
                    {listColumns.isVisible("owner") && (
                      <th scope="col" className="min-w-0 relative">
                        <div className="relative flex items-center min-w-0">
                          <ColumnResizeHandle
                            {...listColumns.getHandleProps("owner")}
                          />
                          <span className="truncate">
                            {t("fileManager.owner")}
                          </span>
                        </div>
                      </th>
                    )}
                    {listColumns.isVisible("size") && (
                      <th scope="col" className="min-w-0 relative">
                        <div
                          className="relative flex items-center gap-1 cursor-pointer hover:text-fg  justify-end min-w-0"
                          role="button"
                          tabIndex={0}
                          onClick={() => onSortChange?.("size")}
                          onKeyDown={(e) => sortKeyDown(e, "size")}
                        >
                          <ColumnResizeHandle
                            {...listColumns.getHandleProps("size")}
                          />
                          <span className="truncate">
                            {t("fileManager.size")}
                          </span>
                          {sortBy === "size" &&
                            (sortOrder === "asc" ? (
                              <ArrowUp className="size-3" />
                            ) : (
                              <ArrowDown className="size-3" />
                            ))}
                        </div>
                      </th>
                    )}
                    {listColumns.isVisible("permissions") && (
                      <th scope="col" className="min-w-0 relative">
                        <div className="relative flex items-center justify-end min-w-0">
                          <ColumnResizeHandle
                            {...listColumns.getHandleProps("permissions")}
                          />
                          <span className="truncate">
                            {t("fileManager.permissions")}
                          </span>
                        </div>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="block">
                  {parentListRow && (
                    <tr className="block">
                      <td className="block">{parentListRow}</td>
                    </tr>
                  )}
                  {createIntent && (
                    <tr className="block">
                      <td className="block">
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
                          isSelected ? "bg-selected" : "hover:bg-hover",
                          dragState.target?.path === file.path && "bg-selected",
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
                          className={cn(
                            "flex items-center overflow-hidden pointer-events-none",
                            compact ? "gap-2" : "gap-3",
                            isEditing && "col-span-full",
                          )}
                        >
                          <div className="shrink-0">
                            {getFileIcon(file, viewMode, compact)}
                          </div>
                          {isEditing ? (
                            <input
                              ref={editInputRef}
                              type="text"
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={handleEditKeyDown}
                              onBlur={handleEditConfirm}
                              className={cn(
                                "flex-1 min-w-0 border border-accent-brand/60 bg-card px-2 py-0 text-xs rounded-none outline-none focus:ring-1 focus:ring-accent-brand/50 pointer-events-auto select-text",
                                compact ? "h-5" : "h-6",
                              )}
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                            />
                          ) : (
                            <span
                              className="font-medium truncate"
                              title={file.name}
                            >
                              {file.name}
                              {file.type === "link" && file.linkTarget && (
                                <span className="text-accent-brand ml-1 normal-case font-normal">
                                  → {file.linkTarget}
                                </span>
                              )}
                            </span>
                          )}
                        </td>

                        {!isEditing && listColumns.isVisible("modified") && (
                          <td className="text-small text-fg-dim pointer-events-none truncate">
                            {file.modified || "-"}
                          </td>
                        )}

                        {!isEditing && listColumns.isVisible("owner") && (
                          <td className="text-small text-fg-dim truncate pointer-events-none">
                            {file.owner
                              ? `${file.owner}${file.group ? `:${file.group}` : ""}`
                              : "-"}
                          </td>
                        )}

                        {!isEditing && listColumns.isVisible("size") && (
                          <td className="text-small text-right text-fg-dim tabular-nums pointer-events-none truncate">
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
                          <td className="text-small text-right font-mono text-fg-dim pointer-events-none truncate">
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
              className="absolute border border-accent-brand bg-accent-brand/10 pointer-events-none z-50"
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
          <div className="absolute inset-0 flex items-center justify-center bg-background/50 z-10 pointer-events-none">
            <div className="text-center p-8 bg-card/95 border border-accent-brand/40 flex flex-col items-center gap-4">
              <Upload className="size-12 text-accent-brand" />
              <p className="text-[10px] font-bold uppercase tracking-widest text-accent-brand">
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
          <div className="flex shrink-0 items-center justify-between px-3 py-1">
            {counts}
          </div>
        }
      >
        {counts}
      </ToolStatus>

      {dragState.type === "internal" &&
        (dragState.files.length > 0 || dragState.draggedFiles?.length > 0) &&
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
            <div className="bg-card border border-border rounded-none shadow-md px-3 py-2 flex items-center gap-2">
              {(() => {
                const files =
                  dragState.files.length > 0
                    ? dragState.files
                    : dragState.draggedFiles || [];
                return dragState.target ? (
                  dragState.target.type === "directory" ? (
                    <>
                      <Move className="size-3.5 text-accent-brand" />
                      <span className="text-[10px] font-bold uppercase tracking-widest text-foreground">
                        {t("fileManager.moveTo", {
                          name: dragState.target.name,
                        })}
                      </span>
                    </>
                  ) : (
                    <>
                      <GitCompare className="size-3.5 text-accent-brand" />
                      <span className="text-[10px] font-bold uppercase tracking-widest text-foreground">
                        {t("fileManager.diffCompareWith", {
                          name: dragState.target.name,
                        })}
                      </span>
                    </>
                  )
                ) : (
                  <>
                    <Download className="size-3.5 text-accent-brand" />
                    <span className="text-[10px] font-bold uppercase tracking-widest text-foreground">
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

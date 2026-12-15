import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { ToolbarBand } from "@/components/panel-layout";
import { cn } from "@/lib/utils";
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CornerLeftUp,
  Download,
  Eye,
  EyeOff,
  File,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Link2,
  RefreshCw,
  X,
} from "lucide-react";
import { LocalFileContextMenu } from "./LocalFileContextMenu.tsx";
import { ColumnResizeHandle } from "./components/ColumnResizeHandle.tsx";
import { ColumnVisibilityMenu } from "./components/ColumnVisibilityMenu.tsx";
import { formatFileSize } from "./file-manager-utils.ts";
import { revealLocalPath } from "./lib/local-files";
import {
  describeLocalKind,
  formatLocalModified,
} from "./local-transfer-utils.ts";
import type { LocalFileEntry } from "./local-types";

function LocalEntryIcon({ entry }: { entry: LocalFileEntry }) {
  if (entry.type === "directory") {
    return <Folder className="size-4 text-accent-brand fill-accent-brand/20" />;
  }
  if (entry.type === "link") {
    return <Link2 className="size-4 text-muted-foreground" />;
  }
  return <File className="size-4 text-muted-foreground" />;
}

import { useLocalFilePane, type LocalFilePaneProps } from "./useLocalFilePane";
export function LocalFilePane(props: LocalFilePaneProps) {
  const {
    t,
    homePath,
    currentPath,
    parentPath,
    entries,
    loading,
    error,
    pathInput,
    setPathInput,
    showHidden,
    setShowHidden,
    selected,
    setSelected,
    setAnchorPath,
    nav,
    creating,
    setCreating,
    newEntryName,
    setNewEntryName,
    renaming,
    setRenaming,
    contextMenu,
    dropTarget,
    scrollRef,
    newEntryInputRef,
    renameInputRef,
    visibleEntries,
    columns,
    rowStyle,
    columnMenu,
    setColumnMenu,
    closeColumnMenu,
    virtualizer,
    goBack,
    goForward,
    goUp,
    goHome,
    refresh,
    submitPathInput,
    toggleSort,
    handleRowClick,
    handleRowDragStart,
    handlePaneDragEnter,
    handlePaneDragOver,
    handlePaneDragLeave,
    handlePaneDrop,
    handleFolderDragOver,
    handleFolderDragLeave,
    handleFolderDrop,
    submitNewEntry,
    startRename,
    submitRename,
    openEntry,
    copyEntryPaths,
    trashEntries,
    openContextMenu,
    closeContextMenu,
    handleKeyDown,
    showPaneOverlay,
    parentEntry,
    isParentDropTarget,
    sortIndicator,
    onClose,
    onUploadToRemote,
  } = useLocalFilePane(props);
  return (
    <div
      className="h-full flex flex-col bg-background overflow-hidden relative"
      data-testid="local-file-pane"
      onDragEnter={handlePaneDragEnter}
      onDragOver={handlePaneDragOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={handlePaneDrop}
    >
      {/* Header */}
      <ToolbarBand>
        <span className="hidden lg:inline text-[10px] font-bold uppercase tracking-widest text-muted-foreground px-1">
          {t("fileManager.localFiles")}
        </span>
        <div className="flex items-center border border-border rounded-none overflow-hidden">
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none"
            onClick={goBack}
            disabled={!nav.canBack}
            title={t("fileManager.back")}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={goForward}
            disabled={!nav.canForward}
            title={t("fileManager.forward")}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={goUp}
            disabled={!parentPath}
            title={t("fileManager.up")}
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={goHome}
            disabled={!homePath}
            title={t("fileManager.localHome")}
          >
            <Home className="size-4" />
          </Button>
        </div>

        <Input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitPathInput();
            if (e.key === "Escape" && currentPath) setPathInput(currentPath);
          }}
          onBlur={() => currentPath && setPathInput(currentPath)}
          spellCheck={false}
          className="h-7 flex-1 min-w-0 text-xs font-mono bg-muted/50 border-border rounded-none focus:ring-1 focus:ring-accent-brand/50"
          placeholder={t("fileManager.localPathPlaceholder")}
        />

        <div className="flex items-center border border-border rounded-none overflow-hidden">
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none"
            onClick={refresh}
            disabled={!currentPath || loading}
            title={t("fileManager.refresh")}
          >
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={() => setCreating("folder")}
            disabled={!currentPath}
            title={t("fileManager.newFolder")}
          >
            <FolderPlus className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={() => setShowHidden((prev) => !prev)}
            title={
              showHidden
                ? t("fileManager.localHideHidden")
                : t("fileManager.localShowHidden")
            }
          >
            {showHidden ? (
              <Eye className="size-4" />
            ) : (
              <EyeOff className="size-4" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none border-l border-border"
            onClick={() => currentPath && void revealLocalPath(currentPath)}
            disabled={!currentPath}
            title={t("fileManager.localRevealInFileManager")}
          >
            <FolderOpen className="size-4" />
          </Button>
        </div>

        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7 rounded-none"
            onClick={onClose}
            title={t("fileManager.hideLocalFiles")}
          >
            <X className="size-4" />
          </Button>
        )}
      </ToolbarBand>

      {/* Column headers */}
      <div
        className="grid gap-2 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/70 border-b border-border bg-background select-none"
        style={rowStyle}
        title={t("fileManager.columnsHint")}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setColumnMenu({ x: e.clientX, y: e.clientY, visible: true });
        }}
      >
        <button
          type="button"
          className="flex items-center gap-1 hover:text-accent-brand transition-colors text-left min-w-0"
          onClick={() => toggleSort("name")}
        >
          <span className="truncate">{t("fileManager.name")}</span>
          {sortIndicator("name")}
        </button>
        {columns.isVisible("modified") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle {...columns.getHandleProps("modified")} />
            <button
              type="button"
              className="flex items-center gap-1 hover:text-accent-brand transition-colors text-left min-w-0 flex-1"
              onClick={() => toggleSort("modified")}
            >
              <span className="truncate">{t("fileManager.modified")}</span>
              {sortIndicator("modified")}
            </button>
          </div>
        )}
        {columns.isVisible("size") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle {...columns.getHandleProps("size")} />
            <button
              type="button"
              className="flex items-center gap-1 justify-end hover:text-accent-brand transition-colors min-w-0 flex-1"
              onClick={() => toggleSort("size")}
            >
              <span className="truncate">{t("fileManager.size")}</span>
              {sortIndicator("size")}
            </button>
          </div>
        )}
        {columns.isVisible("kind") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle {...columns.getHandleProps("kind")} />
            <button
              type="button"
              className="flex items-center gap-1 hover:text-accent-brand transition-colors text-left min-w-0 flex-1"
              onClick={() => toggleSort("kind")}
            >
              <span className="truncate">{t("fileManager.kind")}</span>
              {sortIndicator("kind")}
            </button>
          </div>
        )}
      </div>

      <ColumnVisibilityMenu
        x={columnMenu.x}
        y={columnMenu.y}
        isVisible={columnMenu.visible}
        columns={columns}
        onClose={closeColumnMenu}
      />

      {/* Body */}
      <div
        ref={scrollRef}
        className={cn(
          "flex-1 min-h-0 overflow-y-auto thin-scrollbar relative",
          showPaneOverlay && "bg-muted/20",
        )}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => {
          setSelected(new Set());
          setAnchorPath(null);
        }}
        onContextMenu={(e) => openContextMenu(e)}
      >
        {parentEntry && (
          <div
            data-parent-entry
            title={t("fileManager.goToParentFolder")}
            style={rowStyle}
            className={cn(
              "grid gap-2 px-3 items-center text-xs cursor-default border-b border-border hover:bg-muted/50 rounded-none select-none transition-colors h-[34px]",
              isParentDropTarget &&
                "bg-accent-brand/20 outline outline-1 outline-dashed outline-accent-brand",
            )}
            onClick={(e) => {
              e.stopPropagation();
              goUp();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDragOver={(e) => handleFolderDragOver(e, parentEntry)}
            onDragLeave={(e) => handleFolderDragLeave(e, parentEntry)}
            onDrop={(e) => handleFolderDrop(e, parentEntry)}
          >
            <div className="flex items-center gap-2.5 overflow-hidden pointer-events-none">
              <span className="shrink-0">
                <CornerLeftUp className="size-4 text-muted-foreground" />
              </span>
              <span className="font-medium text-muted-foreground">..</span>
            </div>
          </div>
        )}

        {creating && (
          <div
            className="grid gap-2 px-3 items-center text-xs border-b border-border h-[34px]"
            style={rowStyle}
          >
            <div className="flex items-center gap-2.5">
              {creating === "folder" ? (
                <Folder className="size-4 text-accent-brand shrink-0" />
              ) : (
                <File className="size-4 text-muted-foreground shrink-0" />
              )}
              <input
                ref={newEntryInputRef}
                value={newEntryName}
                onChange={(e) => setNewEntryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitNewEntry();
                  if (e.key === "Escape") {
                    setCreating(null);
                    setNewEntryName("");
                  }
                }}
                onBlur={() => void submitNewEntry()}
                onClick={(e) => e.stopPropagation()}
                placeholder={
                  creating === "folder"
                    ? t("fileManager.newFolder")
                    : t("fileManager.newFile")
                }
                className="flex-1 min-w-0 border border-accent-brand/60 bg-card px-2 py-0.5 text-xs rounded-none outline-none focus:ring-1 focus:ring-accent-brand/50"
              />
            </div>
          </div>
        )}

        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
            <p className="font-bold uppercase tracking-widest text-[10px]">
              {t("fileManager.localCannotOpenFolder")}
            </p>
            <p className="font-mono break-all opacity-80">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="rounded-none mt-2 text-[10px] font-bold uppercase tracking-widest"
              onClick={goHome}
            >
              {t("fileManager.localHome")}
            </Button>
          </div>
        ) : visibleEntries.length === 0 && !loading ? (
          <div className="flex-1 min-h-[200px] flex flex-col items-center justify-center gap-2 text-muted-foreground select-none pointer-events-none">
            <Folder className="size-8 text-muted-foreground/30" />
            <span className="text-xs">{t("fileManager.emptyFolder")}</span>
          </div>
        ) : (
          <div
            className="relative w-full"
            style={{ height: virtualizer.getTotalSize() }}
          >
            {virtualizer.getVirtualItems().map((vItem) => {
              const entry = visibleEntries[vItem.index];
              if (!entry) return null;
              const isSelected = selected.has(entry.path);
              const isFolderTarget =
                dropTarget?.kind === "folder" && dropTarget.path === entry.path;
              return (
                <div
                  key={entry.path}
                  data-index={vItem.index}
                  ref={virtualizer.measureElement}
                  className="absolute top-0 left-0 w-full"
                  style={{ transform: `translateY(${vItem.start}px)` }}
                >
                  <div
                    data-local-path={entry.path}
                    draggable
                    style={rowStyle}
                    className={cn(
                      "grid gap-2 px-3 items-center text-xs cursor-default border-b border-border hover:bg-muted/50 rounded-none select-none transition-colors h-[34px]",
                      isSelected &&
                        "bg-accent-brand/10 hover:bg-accent-brand/10",
                      isFolderTarget &&
                        "bg-accent-brand/20 outline outline-1 outline-dashed outline-accent-brand",
                      entry.hidden && "opacity-60",
                    )}
                    onClick={(e) => handleRowClick(entry, e)}
                    onContextMenu={(e) => openContextMenu(e, entry)}
                    onDragStart={(e) => handleRowDragStart(e, entry)}
                    onDragOver={(e) => handleFolderDragOver(e, entry)}
                    onDragLeave={(e) => handleFolderDragLeave(e, entry)}
                    onDrop={(e) => handleFolderDrop(e, entry)}
                    title={entry.path}
                  >
                    <div className="flex items-center gap-2.5 overflow-hidden pointer-events-none">
                      <span className="shrink-0">
                        <LocalEntryIcon entry={entry} />
                      </span>
                      {renaming?.path === entry.path ? (
                        <input
                          ref={renameInputRef}
                          value={renaming.name}
                          onChange={(e) =>
                            setRenaming({
                              path: entry.path,
                              name: e.target.value,
                            })
                          }
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") void submitRename();
                            if (e.key === "Escape") setRenaming(null);
                          }}
                          onBlur={() => void submitRename()}
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          draggable={false}
                          onDragStart={(e) => e.preventDefault()}
                          className="flex-1 min-w-0 border border-accent-brand/60 bg-card px-2 py-0.5 text-xs rounded-none outline-none focus:ring-1 focus:ring-accent-brand/50 pointer-events-auto"
                        />
                      ) : (
                        <span className="font-medium truncate">
                          {entry.name}
                          {entry.type === "link" && entry.linkTarget && (
                            <span className="text-accent-brand ml-1 font-normal">
                              → {entry.linkTarget}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    {columns.isVisible("modified") && (
                      <span className="text-muted-foreground truncate pointer-events-none tabular-nums">
                        {formatLocalModified(entry.modifiedTimestamp)}
                      </span>
                    )}
                    {columns.isVisible("size") && (
                      <span className="text-muted-foreground text-right pointer-events-none tabular-nums truncate">
                        {entry.type === "directory"
                          ? "--"
                          : formatFileSize(entry.size)}
                      </span>
                    )}
                    {columns.isVisible("kind") && (
                      <span className="text-muted-foreground truncate pointer-events-none">
                        {describeLocalKind(entry)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Sits outside the scrolling list: an absolutely positioned child of a
          scroll container scrolls away with the content, so the hint would
          land above the viewport whenever the list is scrolled down. */}
      {showPaneOverlay && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/50 border-2 border-dashed border-accent z-10 pointer-events-none">
          <div className="text-center p-6 bg-card/95 border border-accent-brand/40 flex flex-col items-center gap-3">
            <Download className="size-10 text-accent-brand" />
            <p className="text-[10px] font-bold uppercase tracking-widest text-accent-brand">
              {t("fileManager.dropToDownloadHere")}
            </p>
          </div>
        </div>
      )}

      <LocalFileContextMenu
        x={contextMenu.x}
        y={contextMenu.y}
        entries={contextMenu.entries}
        isVisible={contextMenu.visible}
        showHidden={showHidden}
        canUpload={!!onUploadToRemote}
        onClose={closeContextMenu}
        onOpen={openEntry}
        onUploadToRemote={(targets) =>
          onUploadToRemote?.(targets.map((e) => e.path))
        }
        onReveal={(entry) => {
          const target = entry?.path ?? currentPath;
          if (target) void revealLocalPath(target);
        }}
        onRename={startRename}
        onCopyPath={copyEntryPaths}
        onNewFolder={() => setCreating("folder")}
        onNewFile={() => setCreating("file")}
        onRefresh={refresh}
        onToggleHidden={() => setShowHidden((prev) => !prev)}
        onDelete={trashEntries}
      />

      {/* Footer */}
      <div className="flex items-center justify-between px-3 py-1 border-t border-border text-[10px] text-muted-foreground">
        <span>
          {t("fileManager.localItemCount", { count: visibleEntries.length })}
        </span>
        {selected.size > 0 && (
          <span>
            {t("fileManager.localSelectedCount", { count: selected.size })}
          </span>
        )}
      </div>
    </div>
  );
}

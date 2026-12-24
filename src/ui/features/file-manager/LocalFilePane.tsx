import { RefreshIcon } from "@/components/spinner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { ToolbarBand } from "@/components/panel-layout";
import { cn } from "@/lib/utils";
import { ACTIVE_RING, keyboardMenuPoint } from "./grid-active";
import {
  ArrowUpIcon,
  ArrowUpLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  EyeClosedIcon,
  EyeIcon,
  FileDirectoryIcon,
  FileDirectoryOpenFillIcon,
  FileIcon,
  HomeIcon,
  LinkIcon,
  XIcon,
} from "@/components/icons";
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
    return <FileDirectoryIcon className="size-4 text-accent fill-accent" />;
  }
  if (entry.type === "link") {
    return <LinkIcon className="size-4 text-fg-dim" />;
  }
  return <FileIcon className="size-4 text-fg-dim" />;
}

import { useLocalFilePane, type LocalFilePaneProps } from "./useLocalFilePane";
import { kit } from "@/components/kit-looks";
export function LocalFilePane(props: LocalFilePaneProps) {
  const {
    t,
    homePath,
    currentPath,
    parentPath,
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
    rowIds,
    activeIndex,
    activeShown,
    showPaneOverlay,
    parentEntry,
    isParentDropTarget,
    sortIndicator,
    onClose,
    onUploadToRemote,
  } = useLocalFilePane(props);
  return (
    <div
      className={`h-full flex flex-col overflow-hidden relative ${kit.content}`}
      data-testid="local-file-pane"
      onDragEnter={handlePaneDragEnter}
      onDragOver={handlePaneDragOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={handlePaneDrop}
    >
      {/* Header */}
      <ToolbarBand>
        <span className="hidden lg:inline text-small font-strong text-fg-dim px-1">
          {t("fileManager.localFiles")}
        </span>
        <div
          className={`flex items-center rounded-control overflow-hidden ${kit.lineBox}`}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-control rounded-control"
            onClick={goBack}
            disabled={!nav.canBack}
            title={t("fileManager.back")}
          >
            <ChevronLeftIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={goForward}
            disabled={!nav.canForward}
            title={t("fileManager.forward")}
          >
            <ChevronRightIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={goUp}
            disabled={!parentPath}
            title={t("fileManager.up")}
          >
            <ArrowUpIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={goHome}
            disabled={!homePath}
            title={t("fileManager.localHome")}
          >
            <HomeIcon className="size-4" />
          </Button>
        </div>

        <Input
          aria-label={t("fileManager.localPathPlaceholder")}
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submitPathInput();
            if (e.key === "Escape" && currentPath) setPathInput(currentPath);
          }}
          onBlur={() => currentPath && setPathInput(currentPath)}
          spellCheck={false}
          className={`h-control flex-1 min-w-0 text-small font-mono rounded-control ${kit.hoverFill} ${kit.lineColor} ${kit.focusRing}`}
          placeholder={t("fileManager.localPathPlaceholder")}
        />

        <div
          className={`flex items-center rounded-control overflow-hidden ${kit.lineBox}`}
        >
          <Button
            variant="ghost"
            size="icon"
            className="size-control rounded-control"
            onClick={refresh}
            disabled={!currentPath || loading}
            title={t("fileManager.refresh")}
          >
            <RefreshIcon busy={Boolean(loading)} className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={() => setCreating("folder")}
            disabled={!currentPath}
            title={t("fileManager.newFolder")}
          >
            <FileDirectoryIcon className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={() => setShowHidden((prev) => !prev)}
            title={
              showHidden
                ? t("fileManager.localHideHidden")
                : t("fileManager.localShowHidden")
            }
          >
            {showHidden ? (
              <EyeIcon className="size-4" />
            ) : (
              <EyeClosedIcon className="size-4" />
            )}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={`size-control rounded-control ${kit.lineStart}`}
            onClick={() => currentPath && void revealLocalPath(currentPath)}
            disabled={!currentPath}
            title={t("fileManager.localRevealInFileManager")}
          >
            <FileDirectoryOpenFillIcon className="size-4" />
          </Button>
        </div>

        {onClose && (
          <Button
            variant="ghost"
            size="icon"
            className="size-control rounded-control"
            onClick={onClose}
            title={t("fileManager.hideLocalFiles")}
          >
            <XIcon className="size-4" />
          </Button>
        )}
      </ToolbarBand>

      {/* Column headers */}
      <div
        className={`grid gap-2 px-3 py-1 text-small font-strong text-fg-dim select-none ${kit.content} ${kit.lineBottom}`}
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
          className="flex items-center gap-1 hover:text-link text-start min-w-0"
          onClick={() => toggleSort("name")}
        >
          <span className="truncate">{t("fileManager.name")}</span>
          {sortIndicator("name")}
        </button>
        {columns.isVisible("modified") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle
              {...columns.getHandleProps("modified")}
              label={t("fileManager.modified")}
            />
            <button
              type="button"
              className="flex items-center gap-1 hover:text-link text-start min-w-0 flex-1"
              onClick={() => toggleSort("modified")}
            >
              <span className="truncate">{t("fileManager.modified")}</span>
              {sortIndicator("modified")}
            </button>
          </div>
        )}
        {columns.isVisible("size") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle
              {...columns.getHandleProps("size")}
              label={t("fileManager.size")}
            />
            <button
              type="button"
              className="flex items-center gap-1 justify-end hover:text-link min-w-0 flex-1"
              onClick={() => toggleSort("size")}
            >
              <span className="truncate">{t("fileManager.size")}</span>
              {sortIndicator("size")}
            </button>
          </div>
        )}
        {columns.isVisible("kind") && (
          <div className="relative flex min-w-0">
            <ColumnResizeHandle
              {...columns.getHandleProps("kind")}
              label={t("fileManager.kind")}
            />
            <button
              type="button"
              className="flex items-center gap-1 hover:text-link text-start min-w-0 flex-1"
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
          showPaneOverlay && kit.hoverFill,
        )}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onClick={() => {
          setSelected(new Set());
          setAnchorPath(null);
        }}
        onContextMenu={(e) => {
          const at =
            activeShown && keyboardMenuPoint(e, rowIds.cell(activeIndex));
          if (at) openContextMenu(at, visibleEntries[activeIndex]);
          else openContextMenu(e);
        }}
        role={visibleEntries.length && !error ? "grid" : "group"}
        aria-label={t("fileManager.localFiles")}
        {...(visibleEntries.length > 0 &&
          !error && {
            "aria-multiselectable": true,
            "aria-rowcount": visibleEntries.length,
            "aria-activedescendant": activeShown
              ? rowIds.cell(activeIndex)
              : undefined,
          })}
      >
        {parentEntry && (
          <div role="row">
            <div role="gridcell">
              <button
                type="button"
                data-parent-entry
                title={t("fileManager.goToParentFolder")}
                aria-label={t("fileManager.goToParentFolder")}
                style={rowStyle}
                className={cn(
                  `grid w-full gap-2 px-3 items-center text-start text-small cursor-default rounded-control select-none h-tool-row ${kit.lineBottom} ${kit.hover}`,
                  isParentDropTarget && `${kit.selected} ${kit.ringFocus}`,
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
                <div className="flex items-center gap-2 overflow-hidden pointer-events-none">
                  <span className="shrink-0">
                    <ArrowUpLeftIcon className="size-4 text-fg-dim" />
                  </span>
                  <span className="font-strong text-fg-dim">..</span>
                </div>
              </button>
            </div>
          </div>
        )}

        {creating && (
          <div
            role={visibleEntries.length ? "row" : undefined}
            className={`grid gap-2 px-3 items-center text-small h-tool-row ${kit.lineBottom}`}
            style={rowStyle}
          >
            <div
              role={visibleEntries.length ? "gridcell" : undefined}
              className="flex items-center gap-2"
            >
              {creating === "folder" ? (
                <FileDirectoryIcon className="size-4 text-accent shrink-0" />
              ) : (
                <FileIcon className="size-4 text-fg-dim shrink-0" />
              )}
              <input
                aria-label={t("fileManager.name")}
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
                className={`flex-1 min-w-0 px-2 py-0 text-small rounded-control outline-none ${kit.content} ${kit.pickedBox} ${kit.focusRing}`}
              />
            </div>
          </div>
        )}

        {error ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center text-small text-fg-dim">
            <p className="font-strong text-small">
              {t("fileManager.localCannotOpenFolder")}
            </p>
            <p className="font-mono break-all opacity-80">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="rounded-control mt-2 text-small font-strong"
              onClick={goHome}
            >
              {t("fileManager.localHome")}
            </Button>
          </div>
        ) : visibleEntries.length === 0 && !loading ? (
          <div className="flex-1 min-h-menu flex flex-col items-center justify-center gap-2 text-fg-dim select-none pointer-events-none">
            <FileDirectoryIcon className="size-control text-fg-dim" />
            <span className="text-small">{t("fileManager.emptyFolder")}</span>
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
                  className="absolute top-0 inset-s-0 w-full"
                  style={{ transform: `translateY(${vItem.start}px)` }}
                >
                  <div
                    id={rowIds.cell(vItem.index)}
                    role="row"
                    aria-rowindex={vItem.index + 1}
                    aria-selected={isSelected}
                    data-local-path={entry.path}
                    draggable
                    style={rowStyle}
                    className={cn(
                      `grid gap-2 px-3 items-center text-small cursor-default rounded-control select-none h-tool-row ${kit.lineBottom} ${kit.hover}`,
                      isSelected && `${kit.selected} ${kit.hoverSelected}`,
                      vItem.index === activeIndex && ACTIVE_RING,
                      isFolderTarget && `${kit.selected} ${kit.ringFocus}`,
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
                    <div
                      role="gridcell"
                      className="flex items-center gap-2 overflow-hidden pointer-events-none"
                    >
                      <span className="shrink-0">
                        {entry.type === "directory" && (
                          <span className="sr-only">
                            {t("fileManager.type_directory")}
                          </span>
                        )}
                        <LocalEntryIcon entry={entry} />
                      </span>
                      {renaming?.path === entry.path ? (
                        <input
                          ref={renameInputRef}
                          aria-label={t("fileManager.newNameFor", {
                            name: entry.name,
                          })}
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
                          className={`flex-1 min-w-0 px-2 py-0 text-small rounded-control outline-none pointer-events-auto ${kit.content} ${kit.pickedBox} ${kit.focusRing}`}
                        />
                      ) : (
                        <span className="font-strong truncate">
                          {entry.name}
                          {entry.type === "link" && entry.linkTarget && (
                            <span className="text-link ms-1 font-normal">
                              → {entry.linkTarget}
                            </span>
                          )}
                        </span>
                      )}
                    </div>
                    {columns.isVisible("modified") && (
                      <span
                        role="gridcell"
                        className="text-fg-dim truncate pointer-events-none tabular-nums"
                      >
                        {formatLocalModified(entry.modifiedTimestamp)}
                      </span>
                    )}
                    {columns.isVisible("size") && (
                      <span
                        role="gridcell"
                        className="text-fg-dim text-end pointer-events-none tabular-nums truncate"
                      >
                        {entry.type === "directory"
                          ? "--"
                          : formatFileSize(entry.size)}
                      </span>
                    )}
                    {columns.isVisible("kind") && (
                      <span
                        role="gridcell"
                        className="text-fg-dim truncate pointer-events-none"
                      >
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
        <div
          className={`absolute inset-0 flex items-center justify-center z-10 pointer-events-none ${kit.hoverFill} ${kit.dropBox} ${kit.pickedColor}`}
        >
          <div
            className={`text-center p-6 flex flex-col items-center gap-3 ${kit.hoverFill} ${kit.pickedBox}`}
          >
            <DownloadIcon className="size-action-row text-accent" />
            <p className="text-small font-strong text-link">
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
      <div
        className={`flex items-center justify-between px-3 py-1 text-small text-fg-dim ${kit.lineTop}`}
      >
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

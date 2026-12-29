import { Button } from "@/components/button";
import { cn } from "@/lib/utils";
import { keyboardMenuPoint } from "./grid-active";
import {
  ArrowUpLeftIcon,
  FileDirectoryIcon,
  FileIcon,
  LinkIcon,
} from "@/components/icons";
import { formatFileSize } from "./file-manager-utils.ts";
import {
  describeLocalKind,
  formatLocalModified,
} from "./local-transfer-utils.ts";
import type { LocalFileEntry } from "./local-types";

import { kit } from "@/components/kit-looks";
import type { LocalPane } from "./useLocalFilePane";

function LocalEntryIcon({ entry }: { entry: LocalFileEntry }) {
  if (entry.type === "directory") {
    return <FileDirectoryIcon className="size-4 text-accent fill-accent" />;
  }
  if (entry.type === "link") {
    return <LinkIcon className="size-4 text-fg-dim" />;
  }
  return <FileIcon className="size-4 text-fg-dim" />;
}

/** The folder's entries, only the rows on screen being drawn. */
export function LocalFileList({ pane }: { pane: LocalPane }) {
  const {
    scrollRef,
    showPaneOverlay,
    handleKeyDown,
    setSelected,
    setAnchorPath,
    activeShown,
    rowIds,
    activeIndex,
    openContextMenu,
    visibleEntries,
    error,
    t,
    parentEntry,
    rowStyle,
    isParentDropTarget,
    goUp,
    handleFolderDragOver,
    handleFolderDragLeave,
    handleFolderDrop,
    creating,
    newEntryInputRef,
    newEntryName,
    setNewEntryName,
    submitNewEntry,
    setCreating,
    goHome,
    loading,
    virtualizer,
    selected,
    dropTarget,
    handleRowClick,
    handleRowDragStart,
    renaming,
    renameInputRef,
    setRenaming,
    submitRename,
    columns,
  } = pane;
  return (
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
                if (e.nativeEvent.isComposing) return;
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
                    vItem.index === activeIndex && kit.gridActive,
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
                          if (e.nativeEvent.isComposing) return;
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
  );
}

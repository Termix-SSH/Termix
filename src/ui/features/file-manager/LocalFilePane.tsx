import { DownloadIcon } from "@/components/icons";
import { LocalFileContextMenu } from "./LocalFileContextMenu.tsx";
import { revealLocalPath } from "./lib/local-files";

import { useLocalFilePane, type LocalFilePaneProps } from "./useLocalFilePane";
import {
  LocalColumnHeaders,
  LocalFileToolbar,
} from "./LocalFilePaneHeader.tsx";
import { LocalFileList } from "./LocalFileList.tsx";
import { kit } from "@/components/kit-looks";
export function LocalFilePane(props: LocalFilePaneProps) {
  const pane = useLocalFilePane(props);
  const {
    handlePaneDragEnter,
    handlePaneDragOver,
    handlePaneDragLeave,
    handlePaneDrop,
    showPaneOverlay,
    t,
    contextMenu,
    showHidden,
    onUploadToRemote,
    closeContextMenu,
    openEntry,
    currentPath,
    startRename,
    copyEntryPaths,
    setCreating,
    refresh,
    setShowHidden,
    trashEntries,
    visibleEntries,
    selected,
  } = pane;
  return (
    <div
      className={`h-full flex flex-col overflow-hidden relative ${kit.content}`}
      data-testid="local-file-pane"
      onDragEnter={handlePaneDragEnter}
      onDragOver={handlePaneDragOver}
      onDragLeave={handlePaneDragLeave}
      onDrop={handlePaneDrop}
    >
      <LocalFileToolbar pane={pane} />
      <LocalColumnHeaders pane={pane} />
      <LocalFileList pane={pane} />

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

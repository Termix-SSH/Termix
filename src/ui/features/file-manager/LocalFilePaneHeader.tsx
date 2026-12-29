import { RefreshIcon } from "@/components/spinner";
import { Button } from "@/components/button";
import { Input } from "@/components/input";
import { ToolbarBand } from "@/components/panel-layout";
import {
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EyeClosedIcon,
  EyeIcon,
  FileDirectoryIcon,
  FileDirectoryOpenFillIcon,
  HomeIcon,
  XIcon,
} from "@/components/icons";
import { ColumnResizeHandle } from "./components/ColumnResizeHandle.tsx";
import { ColumnVisibilityMenu } from "./components/ColumnVisibilityMenu.tsx";
import { revealLocalPath } from "./lib/local-files";

import { kit } from "@/components/kit-looks";
import type { LocalPane } from "./useLocalFilePane";

/** Back, forward, the path box and the folder actions. */
export function LocalFileToolbar({ pane }: { pane: LocalPane }) {
  const {
    t,
    goBack,
    nav,
    goForward,
    goUp,
    parentPath,
    goHome,
    homePath,
    pathInput,
    setPathInput,
    submitPathInput,
    currentPath,
    refresh,
    loading,
    setCreating,
    setShowHidden,
    showHidden,
    onClose,
  } = pane;
  return (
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
  );
}

/** The sortable, resizable column titles and their menu. */
export function LocalColumnHeaders({ pane }: { pane: LocalPane }) {
  const {
    rowStyle,
    t,
    setColumnMenu,
    toggleSort,
    sortIndicator,
    columns,
    columnMenu,
    closeColumnMenu,
  } = pane;
  return (
    <>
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
    </>
  );
}

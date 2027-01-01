import { cn } from "@/lib/utils";
import { RefreshIcon } from "@/components/spinner";
import { useIsMobile } from "@/hooks/use-mobile";
import { SearchBox } from "@/components/search-box";
import { ToolbarSelect } from "@/components/panel-layout";
import type { SearchScope } from "./hooks/useFileSearch";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  SidebarCollapseIcon,
} from "@/components/icons";
import { ActionRow } from "@/components/pane";

import { shortcutKey } from "./lib/shortcut-key";
import { ToolbarActions, ToolButton, ViewMenu } from "./toolbar-menus";
import { PathBar } from "./toolbar-path";
import type { FileManagerToolbarProps } from "./toolbar-props";

/** Below this width the path and the buttons no longer share one row. */
const ONE_ROW_WIDTH = 680;

/** Whether the element of the returned ref is narrower than `width`. */
function useNarrowerThan(width: number) {
  const [narrow, setNarrow] = useState(false);
  const ref = useCallback(
    (node: HTMLElement | null) => {
      if (!node || typeof ResizeObserver === "undefined") return;
      const sizes = new ResizeObserver(() =>
        // A hidden tab measures 0: keep what it had.
        setNarrow((was) => (node.clientWidth ? node.clientWidth < width : was)),
      );
      sizes.observe(node);
      return () => sizes.disconnect();
    },
    [width],
  );
  return [ref, narrow] as const;
}

/** Ctrl+F (Cmd+F) goes to the search box of the pane in view. */
function useSearchShortcut(inputRef: React.RefObject<HTMLInputElement | null>) {
  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        shortcutKey(event).toLowerCase() !== "f"
      )
        return;

      const input = inputRef.current;
      if (!input || input.closest('[data-split-focused="false"]')) return;
      const visible =
        typeof input.checkVisibility === "function"
          ? input.checkVisibility({ visibilityProperty: true })
          : input.offsetParent !== null;
      if (!visible) return;
      const active = document.activeElement;
      if (
        active !== input &&
        active?.closest(
          'input, textarea, [contenteditable="true"], [role="dialog"]',
        )
      )
        return;

      event.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", handleSearchShortcut);
    return () => document.removeEventListener("keydown", handleSearchShortcut);
  }, [inputRef]);
}

export function FileManagerToolbar({
  t,
  currentPath,
  navIndex,
  navHistoryLength,
  isLoading,
  sshSessionId,
  selectedFiles,
  searchQuery,
  setSearchQuery,
  searchScope = "folder",
  setSearchScope,
  onSearch,
  canSearchContents = true,
  viewMode,
  setViewMode,
  density,
  setDensity,
  sortBy,
  setSortBy,
  sortOrder,
  setSortOrder,
  setMobileSidebarOpen,
  goBack,
  goForward,
  goUp,
  navigateTo,
  handleRefreshDirectory,
  handleDeleteFiles,
  handleCopyFiles,
  handleFilesDropped,
  handleCreateNewFolder,
  handleCreateNewFile,
  showLocalPaneToggle = false,
  localPaneOpen = false,
  onToggleLocalPane,

  onToggleSidebar,
  compact = false,
  editLocked = false,
  onToggleEditLock,
  onOpenUnfinished,
  protocolSwitch,
  openFiles,
}: FileManagerToolbarProps) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mobile = useIsMobile();

  useSearchShortcut(searchInputRef);

  const nav = (
    key: string,
    icon: React.ReactNode,
    run: () => void,
    disabled = false,
  ) => (
    <ToolButton label={t(key)} onClick={run} disabled={disabled}>
      {icon}
    </ToolButton>
  );
  const actions = (
    <ToolbarActions
      t={t}
      compact={compact}
      editLocked={editLocked}
      selectedFiles={selectedFiles}
      handleCreateNewFile={handleCreateNewFile}
      handleCreateNewFolder={handleCreateNewFolder}
      handleFilesDropped={handleFilesDropped}
      handleDeleteFiles={handleDeleteFiles}
      handleCopyFiles={handleCopyFiles}
    />
  );
  // Narrow places (phones, tablets, split panes, the two SFTP sides) give the
  // path its own row, so the buttons at the end stay on screen.
  const [rowRef, narrow] = useNarrowerThan(ONE_ROW_WIDTH);
  const pathOwnRow = compact || mobile || narrow;
  const scopeSelect = setSearchScope && sshSessionId && (
    <ToolbarSelect<SearchScope>
      value={searchScope}
      onChange={setSearchScope}
      label={t("fileManager.wideSearch.scope")}
      options={[
        { value: "folder", label: t("fileManager.wideSearch.folder") },
        { value: "subfolders", label: t("fileManager.wideSearch.subfolders") },
        ...(canSearchContents
          ? [
              {
                value: "contents" as const,
                label: t("fileManager.wideSearch.contents"),
              },
            ]
          : []),
      ]}
    />
  );
  const moreMenu = (
    <ViewMenu
      t={t}
      editLocked={editLocked}
      onToggleEditLock={onToggleEditLock}
      onOpenUnfinished={onOpenUnfinished}
      showLocalPaneToggle={showLocalPaneToggle}
      localPaneOpen={localPaneOpen}
      onToggleLocalPane={onToggleLocalPane}
      viewMode={viewMode}
      setViewMode={setViewMode}
      density={density}
      setDensity={setDensity}
      sortBy={sortBy}
      setSortBy={setSortBy}
      sortOrder={sortOrder}
      setSortOrder={setSortOrder}
    />
  );
  const pathBar = (
    <PathBar
      t={t}
      navigateTo={navigateTo}
      currentPath={currentPath}
      className="flex min-w-control flex-1 items-center gap-1 overflow-hidden font-mono"
    />
  );
  return (
    <>
      <ActionRow ref={rowRef}>
        {!compact &&
          nav("fileManager.toggleSidebar", <SidebarCollapseIcon />, () => {
            if (!mobile) onToggleSidebar?.();
            else setMobileSidebarOpen((open) => !open);
          })}
        {nav("fileManager.back", <ChevronLeftIcon />, goBack, navIndex <= 0)}
        {nav(
          "fileManager.forward",
          <ChevronRightIcon />,
          goForward,
          navIndex >= navHistoryLength - 1,
        )}
        {nav("fileManager.up", <ChevronUpIcon />, goUp, currentPath === "/")}
        {nav(
          "fileManager.refresh",
          <RefreshIcon busy={Boolean(isLoading && sshSessionId)} />,
          handleRefreshDirectory,
        )}
        {!pathOwnRow && pathBar}
        <SearchBox
          inputRef={searchInputRef}
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={
            searchScope === "folder"
              ? t("fileManager.searchFiles")
              : t("fileManager.wideSearch.pressEnter")
          }
          onEnter={searchScope === "folder" ? undefined : onSearch}
          className={cn(
            "min-w-short-field flex-1",
            !pathOwnRow && "max-w-menu",
          )}
        />
        {!pathOwnRow && scopeSelect}
        {protocolSwitch}
        {openFiles}
        {!mobile && actions}
        {!mobile && moreMenu}
      </ActionRow>
      {pathOwnRow && (
        <ActionRow
          edge="top"
          end={
            mobile ? (
              <>
                {scopeSelect}
                {moreMenu}
              </>
            ) : (
              scopeSelect
            )
          }
        >
          {pathBar}
        </ActionRow>
      )}
      {mobile && (
        <ActionRow edge="top" className="order-last min-h-touch">
          {actions}
        </ActionRow>
      )}
    </>
  );
}

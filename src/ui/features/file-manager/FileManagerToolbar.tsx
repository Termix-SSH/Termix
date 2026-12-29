import { RefreshIcon } from "@/components/spinner";
import { useIsMobile } from "@/hooks/use-mobile";
import { SearchBox } from "@/components/search-box";
import { ToolbarSelect } from "@/components/panel-layout";
import type { SearchScope } from "./hooks/useFileSearch";
import React, { useEffect, useRef } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  SidebarCollapseIcon,
} from "@/components/icons";
import { ActionRow } from "@/components/pane";

import type { FileItem } from "./host-types";
import { shortcutKey } from "./lib/shortcut-key";
import { ToolbarActions, ToolButton, ViewMenu } from "./toolbar-menus";
import { PathBar } from "./toolbar-path";

type SortBy = "name" | "modified" | "size";
type SortOrder = "asc" | "desc";
type ViewMode = "grid" | "list";
type Density = "comfortable" | "compact";

export type FileManagerToolbarProps = {
  t: (key: string) => string;
  currentPath: string;
  navIndex: number;
  navHistoryLength: number;
  isLoading: boolean;
  sshSessionId: string | null;
  selectedFiles: FileItem[];
  searchQuery: string;
  searchScope?: SearchScope;
  setSearchScope?: (scope: SearchScope) => void;
  /** Enter in the search box, for searches below this folder. */
  onSearch?: () => void;
  /** Protocols without commands cannot search inside files. */
  canSearchContents?: boolean;
  setSearchQuery: (query: string) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  density: Density;
  setDensity: (density: Density) => void;
  sortBy: SortBy;
  setSortBy: (sortBy: SortBy) => void;
  sortOrder: SortOrder;
  setSortOrder: (sortOrder: SortOrder) => void;
  setMobileSidebarOpen: (updater: (open: boolean) => boolean) => void;
  goBack: () => void;
  goForward: () => void;
  goUp: () => void;
  navigateTo: (path: string) => void;
  handleRefreshDirectory: () => void;
  handleDeleteFiles: (files: FileItem[]) => void;
  /** Left out where copy is not supported (FTP). */
  handleCopyFiles?: (files: FileItem[]) => void;
  handleFilesDropped: (fileList: FileList) => void;
  handleCreateNewFolder: () => void;
  handleCreateNewFile: () => void;
  /** Desktop app only: show the Local | Remote split-view toggle. */
  showLocalPaneToggle?: boolean;
  localPaneOpen?: boolean;
  onToggleLocalPane?: () => void;
  /** Desktop directories sidebar (mobile uses the overlay instead). */
  onToggleSidebar?: () => void;
  /** Side panel layout: path on its own line, icon only buttons, wrapping. */
  compact?: boolean;
  /** Picks SFTP, FTP, WebDAV or SMB when a host has more than one. */
  protocolSwitch?: React.ReactNode;
  openFiles?: React.ReactNode;
  /** Guard against misclicks: blocks changes, browsing still works. */
  editLocked?: boolean;
  onToggleEditLock?: () => void;
  /** Left out where uploads can't be continued. */
  onOpenUnfinished?: () => void;
};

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
  // Narrow places (phones, the two SFTP sides) give the path its own row.
  const pathOwnRow = compact || mobile;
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
      <ActionRow className="max-sm:h-auto max-sm:min-h-action-row max-sm:flex-wrap max-sm:py-1">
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
          className="min-w-short-field flex-1"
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
        <ActionRow edge="top" className="order-last h-touch">
          {actions}
        </ActionRow>
      )}
    </>
  );
}

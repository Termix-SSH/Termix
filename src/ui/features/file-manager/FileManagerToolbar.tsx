import { RefreshIcon } from "@/components/spinner";
import { useIsMobile } from "@/hooks/use-mobile";
import { SearchBox } from "@/components/search-box";
import { ToolbarSelect } from "@/components/panel-layout";
import type { SearchScope } from "./hooks/useFileSearch";
import React, { useEffect, useRef, useState } from "react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FileDirectoryIcon,
  FileIcon,
  UploadIcon,
  KebabHorizontalIcon,
  SidebarCollapseIcon,
  TrashIcon,
  CopyIcon,
} from "@/components/icons";
import { ActionRow } from "@/components/pane";
import { Input } from "@/components/input";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";

import type { FileItem } from "./host-types";
import { shortcutKey } from "./lib/shortcut-key";

type SortBy = "name" | "modified" | "size";
type SortOrder = "asc" | "desc";
type ViewMode = "grid" | "list";
type Density = "comfortable" | "compact";

type FileManagerToolbarProps = {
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

function Breadcrumb({
  currentPath,
  navigateTo,
  t,
}: Pick<FileManagerToolbarProps, "currentPath" | "navigateTo" | "t">) {
  const scrollRef = useRef<HTMLDivElement>(null);
  // Long paths keep the current folder in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const toEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    toEnd();
    if (typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(toEnd);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [currentPath]);
  return (
    <>
      <FileDirectoryIcon className="me-2 size-icon text-fg-dim shrink-0" />
      {/* A path reads left to right. */}
      <div
        ref={scrollRef}
        dir="ltr"
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto scrollbar-none text-small whitespace-nowrap"
      >
        {currentPath.split("/").map((part, i, arr) => (
          <React.Fragment key={i}>
            {part === "" && i === 0 ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTo("/");
                }}
                className="hover:text-link"
              >
                {t("fileManager.root")}
              </button>
            ) : part !== "" ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTo(arr.slice(0, i + 1).join("/") || "/");
                }}
                className="hover:text-link"
              >
                {part}
              </button>
            ) : null}
            {i < arr.length - 1 && part !== "" && (
              <ChevronRightIcon className="size-icon text-fg-dim shrink-0" />
            )}
            {i === 0 && arr.length > 1 && part === "" && (
              <ChevronRightIcon className="size-icon text-fg-dim shrink-0" />
            )}
          </React.Fragment>
        ))}
      </div>
    </>
  );
}

function PathBar({
  currentPath,
  navigateTo,
  t,
  className,
}: Pick<FileManagerToolbarProps, "currentPath" | "navigateTo" | "t"> & {
  className: string;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const [value, setValue] = useState(currentPath);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    if (!isEditing) return;
    doneRef.current = false;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, [isEditing]);

  const commit = (path: string) => {
    if (doneRef.current) return;
    doneRef.current = true;
    setIsEditing(false);
    const trimmed = path.trim();
    if (trimmed && trimmed !== currentPath) {
      navigateTo(trimmed);
    }
  };

  const cancel = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <div className={className}>
        <FileDirectoryIcon className="me-2 size-icon text-fg-dim shrink-0" />
        <Input
          aria-label={t("fileManager.path")}
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit(value);
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          onBlur={() => commit(value)}
          className="flex-1 min-w-0 font-mono"
        />
      </div>
    );
  }

  return (
    <div
      role="group"
      tabIndex={0}
      aria-label={t("fileManager.path")}
      onKeyDown={(e) => {
        if (
          e.target === e.currentTarget &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          setValue(currentPath);
          setIsEditing(true);
        }
      }}
      className={`${className} cursor-text`}
      onClick={() => {
        setValue(currentPath);
        setIsEditing(true);
      }}
    >
      <Breadcrumb currentPath={currentPath} navigateTo={navigateTo} t={t} />
    </div>
  );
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
  const uploadInputRef = useRef<HTMLInputElement>(null);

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

      const input = searchInputRef.current;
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
  }, []);

  const nav = (
    key: string,
    icon: React.ReactNode,
    run: () => void,
    disabled = false,
  ) => (
    <Button
      variant="ghost"
      size="icon"
      title={t(key)}
      aria-label={t(key)}
      onClick={run}
      disabled={disabled}
    >
      {icon}
    </Button>
  );
  const actions = (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            disabled={editLocked}
            size={compact ? "icon" : undefined}
            title={compact ? t("fileManager.new") : undefined}
            aria-label={compact ? t("fileManager.new") : undefined}
          >
            <FileIcon />
            {!compact && t("fileManager.new")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={handleCreateNewFile}>
            <FileIcon />
            {t("fileManager.newFile")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={handleCreateNewFolder}>
            <FileDirectoryIcon />
            {t("fileManager.newFolder")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Button
        onClick={() => uploadInputRef.current?.click()}
        disabled={editLocked}
        size={compact ? "icon" : undefined}
        title={compact ? t("fileManager.upload") : undefined}
        aria-label={compact ? t("fileManager.upload") : undefined}
      >
        <UploadIcon />
        {!compact && t("fileManager.upload")}
      </Button>
      <input
        ref={uploadInputRef}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) handleFilesDropped(e.target.files);
          e.target.value = "";
        }}
      />
      {selectedFiles.length > 0 && (
        <>
          {nav(
            "fileManager.delete",
            <TrashIcon />,
            () => handleDeleteFiles(selectedFiles),
            editLocked,
          )}
          {handleCopyFiles &&
            nav("fileManager.copy", <CopyIcon />, () =>
              handleCopyFiles(selectedFiles),
            )}
        </>
      )}
    </>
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
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("common.moreActions")}
            >
              <KebabHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onToggleEditLock && (
              <DropdownMenuItem onSelect={onToggleEditLock}>
                {t(
                  editLocked
                    ? "fileManager.unlockChanges"
                    : "fileManager.lockChanges",
                )}
              </DropdownMenuItem>
            )}
            {onOpenUnfinished && (
              <DropdownMenuItem onSelect={onOpenUnfinished}>
                {t("fileManager.uploads.title")}
              </DropdownMenuItem>
            )}
            {showLocalPaneToggle && (
              <DropdownMenuItem onSelect={onToggleLocalPane}>
                {t(
                  localPaneOpen
                    ? "fileManager.hideLocalFiles"
                    : "fileManager.showLocalFiles",
                )}
              </DropdownMenuItem>
            )}
            <DropdownMenuRadioGroup
              value={viewMode}
              onValueChange={(v) => setViewMode(v as ViewMode)}
            >
              <DropdownMenuRadioItem value="list">
                {t("panel.listView")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="grid">
                {t("panel.gridView")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuItem
              onSelect={() =>
                setDensity(density === "compact" ? "comfortable" : "compact")
              }
            >
              {t(
                density === "compact"
                  ? "panel.comfortableRows"
                  : "panel.compactRows",
              )}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={sortBy}
              onValueChange={(v) => setSortBy(v as SortBy)}
            >
              <DropdownMenuRadioItem value="name">
                {t("fileManager.sortByName")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="modified">
                {t("fileManager.sortByDate")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="size">
                {t("fileManager.sortBySize")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={sortOrder}
              onValueChange={(v) => setSortOrder(v as SortOrder)}
            >
              <DropdownMenuRadioItem value="asc">
                {t("fileManager.ascending")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="desc">
                {t("fileManager.descending")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </ActionRow>
      {pathOwnRow && (
        <ActionRow edge="top" end={scopeSelect}>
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

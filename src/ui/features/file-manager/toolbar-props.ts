import type React from "react";

import type { SearchScope } from "./hooks/useFileSearch";
import type { FileItem } from "./host-types";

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

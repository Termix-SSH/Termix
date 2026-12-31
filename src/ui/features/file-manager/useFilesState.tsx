import { saveLocal } from "@/lib/local-storage";
import type { SearchScope } from "./hooks/useFileSearch";
import type { UndoAction } from "./file-manager-types";

import { usePluginUiPreferences, useSettings, useTranslation } from "@/app-api";
import { useCarefulConfirm } from "@/components/surface/careful-confirm";
import { useConnectionLog } from "@/components/connection/use-connection-log";
import type { AuthDialogReason } from "@/ssh/dialogs/auth-reason";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useWindowManager } from "@/features/file-manager/components/window-context.ts";
import { type DiskFilesystem } from "./disk-info";
import type {
  CreateIntent,
  FileManagerProps,
  PendingSudoOperation,
} from "./file-manager-types.ts";
import { useFileSelection } from "./hooks/useFileSelection.ts";
import { usePaneWidth } from "./hooks/usePaneWidth.ts";
import {
  availableProtocols,
  fileProtocol,
  hostStartPath,
} from "./host-settings";
import type { FileItem, SSHHost } from "./host-types";
import { createDirectoryPrefetch } from "./lib/directory-prefetch";
import { isEditLocked, useEditLocked } from "./lib/edit-lock";
import {
  peekCachedFileList,
  updateCachedFileList,
} from "./lib/file-list-request-cache";
import { usePreferredProtocol } from "./lib/file-protocol";
import { isLocalFileBrowserAvailable } from "./lib/local-files";
const LOCAL_PANE_OPEN_STORAGE_KEY = "termix:file-manager:local-pane:open";
const SIDEBAR_OPEN_STORAGE_KEY = "termix:file-manager:sidebar:open";
const LOCAL_PANE_WIDTH_STORAGE_KEY = "termix:file-manager:local-pane:width";
const LOCAL_PANE_MIN_WIDTH = 300;
const LOCAL_PANE_DEFAULT_WIDTH = 440;
const SIDEBAR_WIDTH_STORAGE_KEY = "termix:file-manager:sidebar:width";
const SIDEBAR_MIN_WIDTH = 160;
const SIDEBAR_DEFAULT_WIDTH = 224;
export function useFilesState({
  initialHost,
  initialFilePath,
  initialPath,
  onClose,
  onOpenTerminalTab,
  isVisible = true,
  compact = false,
  externalPath,
  onPathChange,
  link,
}: FileManagerProps) {
  const { openWindow } = useWindowManager();
  const { t } = useTranslation();
  const userSettings = useSettings("user").values;
  const confirmBeforeTrash = userSettings.confirmBeforeTrash !== false;
  const openExternallyTypes = userSettings.openExternallyTypes;
  const { addLog, clearLogs } = useConnectionLog();

  const [currentHost] = useState<SSHHost | null>(initialHost || null);
  const { confirm } = useCarefulConfirm(currentHost?.id);
  const preferredProtocol = usePreferredProtocol(currentHost?.id);
  const protocol = fileProtocol(currentHost, preferredProtocol);
  const isFtp = !!protocol && protocol !== "sftp";
  const protocolOptions = availableProtocols(currentHost);
  const editLocked = useEditLocked(currentHost?.id);
  // Reads storage each time so callbacks made before a toggle still see it.
  const blockedByLock = () => {
    if (!isEditLocked(currentHost?.id)) return false;
    toast.info(t("fileManager.lockedNotice"));
    return true;
  };
  const [currentPath, setCurrentPath] = useState(
    initialPath || hostStartPath(initialHost) || ".",
  );
  const currentPathRef = useRef(currentPath);
  const pendingDeleteRef = useRef<Promise<unknown>>(Promise.resolve());
  currentPathRef.current = currentPath;
  const lastSuccessfulPathRef = useRef(
    initialPath || hostStartPath(initialHost) || ".",
  );
  const [navHistory, setNavHistory] = useState<string[]>([
    initialPath || hostStartPath(initialHost) || ".",
  ]);
  const [navIndex, setNavIndex] = useState(0);
  const [files, setFiles] = useState<FileItem[]>([]);
  // Why the folder on screen could not be listed, shown instead of "empty".
  const [listError, setListError] = useState<string | null>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const directoryRequestRef = useRef(0);
  const [isLoading, setIsLoading] = useState(false);
  const [sshSessionId, setSshSessionId] = useState<string | null>(null);
  const sshSessionIdRef = useRef(sshSessionId);
  sshSessionIdRef.current = sshSessionId;
  const paneRootRef = useRef<HTMLDivElement>(null);
  const paneVisibleRef = useRef(isVisible);
  paneVisibleRef.current = isVisible;
  const directoryPrefetchRef = useRef<ReturnType<
    typeof createDirectoryPrefetch
  > | null>(null);
  const foregroundDirectoryLoadsRef = useRef(0);
  const [prefetchListing, setPrefetchListing] = useState<{
    sessionId: string;
    path: string;
    files: FileItem[];
  } | null>(null);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState<SearchScope>("folder");
  const [lastRefreshTime, setLastRefreshTime] = useState<number>(0);
  // An interface preset sets this too, so it is a plugin UI preference.
  const { values: fmPrefs, set: setFmPref } = usePluginUiPreferences<{
    viewMode: "grid" | "list";
  }>();
  const viewMode: "grid" | "list" =
    fmPrefs.viewMode === "grid" ? "grid" : "list";
  const setViewMode = useCallback(
    (next: "grid" | "list") => setFmPref("viewMode", next),
    [setFmPref],
  );
  const [density, setDensity] = useState<"comfortable" | "compact">(() =>
    localStorage.getItem("fileManagerDensity") === "compact"
      ? "compact"
      : "comfortable",
  );
  const [sortBy, setSortBy] = useState<"name" | "modified" | "size">(() => {
    const saved = localStorage.getItem("fileManagerSortBy");
    return saved === "name" || saved === "modified" || saved === "size"
      ? saved
      : "name";
  });
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(() => {
    const saved = localStorage.getItem("fileManagerSortOrder");
    return saved === "asc" || saved === "desc" ? saved : "asc";
  });
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpSessionId, setTotpSessionId] = useState<string | null>(null);
  const [totpPrompt, setTotpPrompt] = useState<string>("");
  const [browserSignInRequired, setBrowserSignInRequired] = useState(false);
  const [browserSignInSessionId, setBrowserSignInSessionId] = useState<
    string | null
  >(null);
  const [browserSignInUrl, setBrowserSignInUrl] = useState<string>("");
  const [browserSignInCode, setBrowserSignInCode] = useState<string>("");
  const [browserSignInLabel, setBrowserSignInLabel] = useState<string>("");
  const [showAuthDialog, setShowAuthDialog] = useState(false);
  const [askFactor, setAskFactor] = useState(false);
  const [authDialogReason, setAuthDialogReason] =
    useState<AuthDialogReason>("no_keyboard");
  const [showPassphraseDialog, setShowPassphraseDialog] = useState(false);
  const [hostKeyChanged, setHostKeyChanged] = useState(false);
  const [pinnedFiles, setPinnedFiles] = useState<Set<string>>(new Set());
  const [sidebarRefreshTrigger, setSidebarRefreshTrigger] = useState(0);
  // Desktop-only Local | Remote split view (Termius-style dual pane).
  const localPaneAvailable = !compact && isLocalFileBrowserAvailable();
  const [localPaneOpen, setLocalPaneOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LOCAL_PANE_OPEN_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [localPaneRefreshToken, setLocalPaneRefreshToken] = useState(0);
  const localPanePath = useRef<string | null>(null);
  // Desktop directories sidebar visibility (mobile uses the overlay state).
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    if (compact) return false;
    try {
      return localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const toggleSidebar = useCallback(() => {
    setSidebarOpen((prev) => {
      const next = !prev;
      saveLocal(SIDEBAR_OPEN_STORAGE_KEY, String(next));
      return next;
    });
  }, []);
  const panesRowRef = useRef<HTMLDivElement>(null);
  const localPaneSize = usePaneWidth({
    storageKey: LOCAL_PANE_WIDTH_STORAGE_KEY,
    defaultWidth: LOCAL_PANE_DEFAULT_WIDTH,
    minWidth: LOCAL_PANE_MIN_WIDTH,
    maxFraction: 0.65,
    containerRef: panesRowRef,
  });
  const sidebarSize = usePaneWidth({
    storageKey: SIDEBAR_WIDTH_STORAGE_KEY,
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
    minWidth: SIDEBAR_MIN_WIDTH,
    maxFraction: 0.4,
    containerRef: panesRowRef,
  });
  const toggleLocalPane = useCallback(() => {
    setLocalPaneOpen((prev) => {
      const next = !prev;
      saveLocal(LOCAL_PANE_OPEN_STORAGE_KEY, String(next));
      return next;
    });
  }, []);
  const [trashOpen, setTrashOpen] = useState(false);
  const [hasConnectionError, setHasConnectionError] = useState<boolean>(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [diskInfo, setDiskInfo] = useState<{
    usedHuman: string;
    totalHuman: string;
    percent: number;
    mount: string | null;
    filesystems: DiskFilesystem[];
  } | null>(null);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    isVisible: boolean;
    files: FileItem[];
  }>({
    x: 0,
    y: 0,
    isVisible: false,
    files: [],
  });

  const [clipboard, setClipboard] = useState<{
    files: FileItem[];
    operation: "copy" | "cut";
    sourceHostId: number | null;
    sourceSessionId: string | null;
  } | null>(null);

  const [undoHistory, setUndoHistory] = useState<UndoAction[]>([]);

  const [createIntent, setCreateIntent] = useState<CreateIntent | null>(null);
  const [editingFile, setEditingFile] = useState<FileItem | null>(null);
  const [permissionsDialogFile, setPermissionsDialogFile] =
    useState<FileItem | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [compressDialogFiles, setCompressDialogFiles] = useState<FileItem[]>(
    [],
  );
  const [transferDialogOpen, setTransferDialogOpen] = useState(false);
  const [transferFiles, setTransferFiles] = useState<FileItem[]>([]);
  const [transferMove, setTransferMove] = useState(false);

  const [sudoDialogOpen, setSudoDialogOpen] = useState(false);
  const [askingUsername, setAskingUsername] = useState(false);
  const [deletingPaths, setDeletingPaths] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const deletingPathsRef = useRef<ReadonlySet<string>>(new Set());
  const updateDeletingPaths = (next: ReadonlySet<string>) => {
    deletingPathsRef.current = next;
    setDeletingPaths(next);
  };
  const [pendingSudoOperation, setPendingSudoOperation] =
    useState<PendingSudoOperation | null>(null);

  const { selectedFiles, clearSelection, setSelection, keepSelection } =
    useFileSelection();

  const commitFilesForPath = useCallback(
    (sessionId: string, path: string, next: FileItem[]) => {
      updateCachedFileList(sessionId, path, next);
      if (
        sshSessionIdRef.current !== sessionId ||
        currentPathRef.current !== path
      ) {
        return;
      }
      directoryRequestRef.current += 1;
      filesRef.current = next;
      setFiles(next);
    },
    [],
  );

  const filesForPath = useCallback((sessionId: string, path: string) => {
    if (
      sshSessionIdRef.current === sessionId &&
      currentPathRef.current === path
    ) {
      return filesRef.current;
    }
    return peekCachedFileList(sessionId, path)?.files ?? [];
  }, []);

  const initialLoadDoneRef = useRef(false);
  const lastPathChangeRef = useRef<string>("");
  const pathChangeTimerRef = useRef<NodeJS.Timeout | null>(null);
  const currentLoadingPathRef = useRef<string>("");
  const keepaliveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const activityLoggedRef = useRef(false);
  const activityLoggingRef = useRef(false);

  useEffect(() => {
    localStorage.setItem("fileManagerDensity", density);
  }, [density]);

  useEffect(() => {
    localStorage.setItem("fileManagerSortBy", sortBy);
    localStorage.setItem("fileManagerSortOrder", sortOrder);
  }, [sortBy, sortOrder]);
  return {
    initialLoadDoneRef,
    setPendingSudoOperation,
    setSudoDialogOpen,
    setFiles,
    setListError,
    directoryRequestRef,
    setPrefetchListing,
    setCurrentPath,
    setNavHistory,
    lastSuccessfulPathRef,
    sshSessionId,
    keepaliveTimerRef,
    setHasConnectionError,
    addLog,
    currentHost,
    totpRequired,
    browserSignInRequired,
    showAuthDialog,
    askFactor,
    setAskFactor,
    showPassphraseDialog,
    hostKeyChanged,
    isVisible,
    activityLoggedRef,
    activityLoggingRef,
    t,
    setIsLoading,
    setAskingUsername,
    clearLogs,
    setBrowserSignInRequired,
    setBrowserSignInSessionId,
    setBrowserSignInUrl,
    setBrowserSignInCode,
    setBrowserSignInLabel,
    setTotpRequired,
    setTotpSessionId,
    setTotpPrompt,
    setAuthDialogReason,
    setShowAuthDialog,
    setShowPassphraseDialog,
    setSshSessionId,
    currentPath,
    clearSelection,
    setHostKeyChanged,
    sshSessionIdRef,
    paneVisibleRef,
    directoryPrefetchRef,
    prefetchListing,
    currentPathRef,
    foregroundDirectoryLoadsRef,
    isFtp,
    files,
    lastPathChangeRef,
    currentLoadingPathRef,
    sudoDialogOpen,
    setIsReconnecting,
    pathChangeTimerRef,
    navIndex,
    setNavIndex,
    externalPath,
    onPathChange,
    navHistory,
    paneRootRef,
    setLastRefreshTime,
    lastRefreshTime,
    setDiskInfo,
    searchQuery,
    searchScope,
    setSearchScope,
    sortBy,
    sortOrder,
    setSidebarRefreshTrigger,
    setLocalPaneRefreshToken,
    blockedByLock,
    pendingDeleteRef,
    localPaneAvailable,
    localPaneOpen,
    localPanePath,
    confirm,
    initialFilePath,
    openWindow,
    openExternallyTypes,
    setUndoHistory,
    setClipboard,
    selectedFiles,
    setContextMenu,
    clipboard,
    setTransferFiles,
    setTransferMove,
    setTransferDialogOpen,
    transferFiles,
    transferMove,
    undoHistory,
    compact,
    link,
    onOpenTerminalTab,
    updateDeletingPaths,
    deletingPathsRef,
    commitFilesForPath,
    filesForPath,
    confirmBeforeTrash,
    pendingSudoOperation,
    setCreateIntent,
    setEditingFile,
    setPermissionsDialogFile,
    createIntent,
    mountedRef,
    setCompressDialogFiles,
    compressDialogFiles,
    totpSessionId,
    onClose,
    browserSignInSessionId,
    browserSignInUrl,
    setPinnedFiles,
    pinnedFiles,
    isReconnecting,
    isLoading,
    hasConnectionError,
    editLocked,
    setSearchQuery,
    viewMode,
    setViewMode,
    density,
    setDensity,
    setSortBy,
    setSortOrder,
    setMobileSidebarOpen,
    protocolOptions,
    protocol,
    toggleLocalPane,
    sidebarOpen,
    toggleSidebar,
    panesRowRef,
    mobileSidebarOpen,
    sidebarSize,
    sidebarRefreshTrigger,
    setTrashOpen,
    diskInfo,
    localPaneSize,
    localPaneRefreshToken,
    listError,
    deletingPaths,
    setSelection,
    keepSelection,
    editingFile,
    contextMenu,
    trashOpen,
    transferDialogOpen,
    totpPrompt,
    browserSignInCode,
    browserSignInLabel,
    authDialogReason,
    permissionsDialogFile,
    askingUsername,
  };
}

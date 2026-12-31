import { readLocal, saveLocal } from "@/lib/local-storage";
import { useTranslation } from "@/app-api";
import { useConfirm } from "@/components/surface/surface-hooks.ts";
import { copyToClipboard } from "@/lib/clipboard";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  TriangleDownIcon as ArrowDown,
  TriangleUpIcon as ArrowUp,
} from "@/components/icons";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  useResizableColumns,
  type ResizableColumnSpec,
} from "./hooks/useResizableColumns.ts";
import {
  createLocalFile,
  createLocalFolder,
  getLocalHome,
  listLocalDirectory,
  openLocalPath,
  renameLocalEntry,
  revealLocalPath,
  trashLocalPaths,
} from "./lib/local-files";
import { gridRowIds, pageSteps, useFocusBack } from "./grid-active";
import { shortcutKey } from "./lib/shortcut-key";
import {
  isRemoteFilesDrag,
  LOCAL_FILES_DRAG_MIME,
  parseInternalFilesDragPayload,
  serializeLocalFilesDragPayload,
  sortLocalEntries,
  type LocalSortField,
} from "./local-transfer-utils.ts";
import type { LocalFileEntry } from "./local-types";

const LAST_PATH_STORAGE_KEY = "termix:file-manager:local-pane:path";
const SHOW_HIDDEN_STORAGE_KEY = "termix:file-manager:local-pane:hidden";
const ROW_HEIGHT = 34;
const COLUMNS_STORAGE_KEY = "termix:file-manager:columns:local";
const LOCAL_COLUMNS: ResizableColumnSpec[] = [
  {
    key: "modified",
    labelKey: "fileManager.modified",
    defaultWidth: 130,
    minWidth: 70,
  },
  { key: "size", labelKey: "fileManager.size", defaultWidth: 72, minWidth: 56 },
  { key: "kind", labelKey: "fileManager.kind", defaultWidth: 64, minWidth: 48 },
];

export interface LocalFilePaneProps {
  /** Bump to force a re-read of the current directory. */
  refreshToken?: number;
  onClose?: () => void;
  /**
   * Remote grid items were dropped on this pane (or on one of its folders).
   * `remotePaths` are the dragged remote paths; `localDir` is where they go.
   */
  onRemoteItemsDropped: (remotePaths: string[], localDir: string) => void;
  /**
   * "Upload to server" from the context menu: sends the given local paths to
   * the remote pane's current folder. Omit to hide the action.
   */
  onUploadToRemote?: (localPaths: string[]) => void;
  onPathChange?: (localPath: string) => void;
  /** The SFTP page sends what is picked here to the other side. */
  onSelectionChange?: (localPaths: string[]) => void;
}

function readStoredPath(): string | null {
  return readLocal(LAST_PATH_STORAGE_KEY);
}

function readStoredShowHidden(): boolean {
  try {
    return localStorage.getItem(SHOW_HIDDEN_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export type LocalPane = ReturnType<typeof useLocalFilePane>;

export function useLocalFilePane({
  refreshToken,
  onClose,
  onRemoteItemsDropped,
  onUploadToRemote,
  onPathChange,
  onSelectionChange,
}: LocalFilePaneProps) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [homePath, setHomePath] = useState<string | null>(null);
  const [currentPath, setCurrentPath] = useState<string | null>(null);
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<LocalFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [showHidden, setShowHidden] = useState(readStoredShowHidden);
  const [sortBy, setSortBy] = useState<LocalSortField>("name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("asc");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useEffect(
    () => onSelectionChange?.([...selected]),
    [selected, onSelectionChange],
  );
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1);
  const [nav, setNav] = useState({ canBack: false, canForward: false });
  const [cursor, setCursor] = useState<string | null>(null);
  const [creating, setCreating] = useState<"folder" | "file" | null>(null);
  const [newEntryName, setNewEntryName] = useState("");
  const [renaming, setRenaming] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    entries: LocalFileEntry[];
    visible: boolean;
  }>({ x: 0, y: 0, entries: [], visible: false });
  const [dropTarget, setDropTarget] = useState<
    { kind: "pane" } | { kind: "folder"; path: string } | null
  >(null);
  const dragCounter = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const newEntryInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const currentPathRef = useRef<string | null>(null);
  currentPathRef.current = currentPath;

  const visibleEntries = useMemo(() => {
    const filtered = showHidden
      ? entries
      : entries.filter((entry) => !entry.hidden);
    return sortLocalEntries(filtered, sortBy, sortOrder);
  }, [entries, showHidden, sortBy, sortOrder]);

  const columns = useResizableColumns({
    storageKey: COLUMNS_STORAGE_KEY,
    columns: LOCAL_COLUMNS,
  });
  const rowStyle = { gridTemplateColumns: columns.gridTemplateColumns };
  const [columnMenu, setColumnMenu] = useState<{
    x: number;
    y: number;
    visible: boolean;
  }>({ x: 0, y: 0, visible: false });
  const closeColumnMenu = useCallback(
    () => setColumnMenu((prev) => ({ ...prev, visible: false })),
    [],
  );

  const virtualizer = useVirtualizer({
    count: visibleEntries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  const loadSeqRef = useRef(0);
  const load = useCallback(
    async (dirPath: string) => {
      // A slower earlier listing must not replace a newer one.
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const listing = await listLocalDirectory(dirPath);
        if (seq !== loadSeqRef.current) return null;
        setCurrentPath(listing.path);
        setParentPath(listing.parent);
        setEntries(listing.entries);
        setPathInput(listing.path);
        setSelected(new Set());
        setAnchorPath(null);
        saveLocal(LAST_PATH_STORAGE_KEY, listing.path);
        onPathChange?.(listing.path);
        return listing.path;
      } catch (err) {
        if (seq !== loadSeqRef.current) return null;
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        if (seq === loadSeqRef.current) setLoading(false);
      }
    },
    [onPathChange],
  );

  const syncNav = useCallback(() => {
    setNav({
      canBack: historyIndexRef.current > 0,
      canForward: historyIndexRef.current < historyRef.current.length - 1,
    });
  }, []);

  const navigateTo = useCallback(
    async (dirPath: string, { record = true }: { record?: boolean } = {}) => {
      const resolved = await load(dirPath);
      if (resolved && record) {
        const kept = historyRef.current.slice(0, historyIndexRef.current + 1);
        if (kept[kept.length - 1] !== resolved) kept.push(resolved);
        historyRef.current = kept;
        historyIndexRef.current = kept.length - 1;
        syncNav();
      }
    },
    [load, syncNav],
  );

  // Initial load: last visited folder, falling back to the home directory.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const info = await getLocalHome();
        if (cancelled) return;
        setHomePath(info.home);
        const start = readStoredPath() || info.home;
        let resolved = await load(start);
        if (!resolved && start !== info.home) {
          resolved = await load(info.home);
        }
        historyRef.current = [resolved || info.home];
        historyIndexRef.current = 0;
        syncNav();
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- first folder loads once
  }, []);

  // External refresh requests (e.g. after a download finished).
  const lastRefreshToken = useRef(refreshToken);
  useEffect(() => {
    if (refreshToken === lastRefreshToken.current) return;
    lastRefreshToken.current = refreshToken;
    if (currentPathRef.current) void load(currentPathRef.current);
  }, [refreshToken, load]);

  useEffect(() => {
    saveLocal(SHOW_HIDDEN_STORAGE_KEY, String(showHidden));
  }, [showHidden]);

  useEffect(() => {
    if (creating) newEntryInputRef.current?.focus();
  }, [creating]);

  useEffect(() => {
    if (!renaming) return;
    const input = renameInputRef.current;
    if (!input) return;
    input.focus();
    // Select the stem so typing replaces the name but keeps the extension.
    const dot = renaming.name.lastIndexOf(".");
    input.setSelectionRange(0, dot > 0 ? dot : renaming.name.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new rename target takes focus, not each key
  }, [renaming?.path]);

  const goBack = () => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current -= 1;
    syncNav();
    void navigateTo(historyRef.current[historyIndexRef.current], {
      record: false,
    });
  };

  const goForward = () => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current += 1;
    syncNav();
    void navigateTo(historyRef.current[historyIndexRef.current], {
      record: false,
    });
  };

  const goUp = () => {
    if (parentPath) void navigateTo(parentPath);
  };

  const goHome = () => {
    if (homePath) void navigateTo(homePath);
  };

  const refresh = () => {
    if (currentPath) void load(currentPath);
  };

  const submitPathInput = () => {
    const trimmed = pathInput.trim();
    if (!trimmed || trimmed === currentPath) return;
    void navigateTo(trimmed);
  };

  const toggleSort = (field: LocalSortField) => {
    if (field === sortBy) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(field);
      setSortOrder("asc");
    }
  };

  const handleRowClick = (entry: LocalFileEntry, event: React.MouseEvent) => {
    event.stopPropagation();
    if (event.detail === 2) {
      openEntry(entry);
      return;
    }

    if (event.shiftKey && anchorPath) {
      const paths = visibleEntries.map((e) => e.path);
      const a = paths.indexOf(anchorPath);
      const b = paths.indexOf(entry.path);
      if (a !== -1 && b !== -1) {
        const [from, to] = a < b ? [a, b] : [b, a];
        setSelected(new Set(paths.slice(from, to + 1)));
        return;
      }
    }

    if (event.metaKey || event.ctrlKey) {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(entry.path)) next.delete(entry.path);
        else next.add(entry.path);
        return next;
      });
      setAnchorPath(entry.path);
      return;
    }

    setSelected(new Set([entry.path]));
    setAnchorPath(entry.path);
  };

  const handleRowDragStart = (
    event: React.DragEvent,
    entry: LocalFileEntry,
  ) => {
    const paths = selected.has(entry.path)
      ? Array.from(selected)
      : [entry.path];
    if (!selected.has(entry.path)) {
      setSelected(new Set([entry.path]));
      setAnchorPath(entry.path);
    }
    const payload = serializeLocalFilesDragPayload(paths);
    event.dataTransfer.setData(LOCAL_FILES_DRAG_MIME, payload);
    event.dataTransfer.setData("text/plain", payload);
    event.dataTransfer.effectAllowed = "copy";
  };

  // ---- Drop target handling (remote grid -> local) ----

  const handlePaneDragEnter = (event: React.DragEvent) => {
    if (!isRemoteFilesDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragCounter.current += 1;
    setDropTarget((prev) => prev ?? { kind: "pane" });
  };

  const handlePaneDragOver = (event: React.DragEvent) => {
    if (!isRemoteFilesDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handlePaneDragLeave = (event: React.DragEvent) => {
    if (!isRemoteFilesDrag(event.dataTransfer)) return;
    event.preventDefault();
    dragCounter.current = Math.max(0, dragCounter.current - 1);
    if (dragCounter.current === 0) setDropTarget(null);
  };

  const finishDrop = (event: React.DragEvent, localDir: string | null) => {
    const remotePaths = parseInternalFilesDragPayload(
      event.dataTransfer.getData("text/plain"),
    );
    dragCounter.current = 0;
    setDropTarget(null);
    if (!remotePaths || !localDir) return;
    onRemoteItemsDropped(remotePaths, localDir);
  };

  const handlePaneDrop = (event: React.DragEvent) => {
    if (!isRemoteFilesDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    finishDrop(event, currentPath);
  };

  const handleFolderDragOver = (
    event: React.DragEvent,
    entry: LocalFileEntry,
  ) => {
    if (entry.type !== "directory" || !isRemoteFilesDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setDropTarget((prev) =>
      prev?.kind === "folder" && prev.path === entry.path
        ? prev
        : { kind: "folder", path: entry.path },
    );
  };

  const handleFolderDragLeave = (
    event: React.DragEvent,
    entry: LocalFileEntry,
  ) => {
    if (entry.type !== "directory" || !isRemoteFilesDrag(event.dataTransfer)) {
      return;
    }
    event.stopPropagation();
    setDropTarget((prev) =>
      prev?.kind === "folder" && prev.path === entry.path
        ? { kind: "pane" }
        : prev,
    );
  };

  const handleFolderDrop = (event: React.DragEvent, entry: LocalFileEntry) => {
    if (entry.type !== "directory" || !isRemoteFilesDrag(event.dataTransfer)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    finishDrop(event, entry.path);
  };

  const reportError = (err: unknown, fallbackKey: string) => {
    const message = err instanceof Error ? err.message : String(err ?? "");
    toast.error(t(fallbackKey), message ? { description: message } : undefined);
  };

  const submitNewEntry = async () => {
    const kind = creating;
    const name = newEntryName.trim();
    setCreating(null);
    setNewEntryName("");
    if (!kind || !name || !currentPath) return;
    try {
      if (kind === "folder") await createLocalFolder(currentPath, name);
      else await createLocalFile(currentPath, name);
      await load(currentPath);
    } catch (err) {
      reportError(err, "fileManager.localCreateFailed");
    }
  };

  const startRename = (entry: LocalFileEntry) => {
    setRenaming({ path: entry.path, name: entry.name });
  };

  const submitRename = async () => {
    const current = renaming;
    setRenaming(null);
    if (!current || !currentPath) return;
    const nextName = current.name.trim();
    const entry = entries.find((e) => e.path === current.path);
    if (!entry || !nextName || nextName === entry.name) return;
    try {
      await renameLocalEntry(entry.path, nextName);
      await load(currentPath);
    } catch (err) {
      reportError(err, "fileManager.localRenameFailed");
    }
  };

  const openEntry = (entry: LocalFileEntry) => {
    if (entry.type === "directory") {
      void navigateTo(entry.path);
    } else {
      void openLocalPath(entry.path).catch(() => {
        void revealLocalPath(entry.path);
      });
    }
  };

  const copyEntryPaths = (targets: LocalFileEntry[]) => {
    if (targets.length === 0) return;
    void copyToClipboard(targets.map((e) => e.path).join("\n")).then((ok) => {
      if (ok) {
        toast.success(
          targets.length === 1
            ? t("fileManager.pathCopiedToClipboard")
            : t("fileManager.pathsCopiedToClipboard", {
                count: targets.length,
              }),
        );
      } else {
        toast.error(t("fileManager.failedToCopyPath"));
      }
    });
  };

  const trashEntries = (targets: LocalFileEntry[]) => {
    if (targets.length === 0 || !currentPath) return;
    const hasDirectory = targets.some((e) => e.type === "directory");
    const message =
      targets.length === 1
        ? t(
            hasDirectory
              ? "fileManager.localTrashConfirmFolder"
              : "fileManager.localTrashConfirmSingle",
            { name: targets[0].name },
          )
        : t("fileManager.localTrashConfirmMany", { count: targets.length });

    void confirm({ title: message }).then((ok) => {
      if (ok)
        void (async () => {
          try {
            const result = await trashLocalPaths(targets.map((e) => e.path));
            if (result.failed.length === 0) {
              toast.success(
                t("fileManager.localTrashed", { count: result.trashed }),
              );
            } else {
              toast.error(t("fileManager.localTrashFailed"), {
                description: result.failed
                  .map((f) => `${f.path}: ${f.error}`)
                  .join("\n"),
              });
            }
          } catch (err) {
            reportError(err, "fileManager.localTrashFailed");
          }
          await load(currentPath);
        })();
      return ok;
    });
  };

  const selectedEntries = () =>
    visibleEntries.filter((e) => selected.has(e.path));

  const openContextMenu = (event: React.MouseEvent, entry?: LocalFileEntry) => {
    event.preventDefault();
    event.stopPropagation();
    let targets: LocalFileEntry[] = [];
    if (entry) {
      if (selected.has(entry.path)) {
        targets = selectedEntries();
      } else {
        setSelected(new Set([entry.path]));
        setAnchorPath(entry.path);
        targets = [entry];
      }
    }
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      entries: targets,
      visible: true,
    });
  };

  const closeContextMenu = useCallback(
    () => setContextMenu((prev) => ({ ...prev, visible: false })),
    [],
  );

  const rowIds = gridRowIds(useId(), 1);
  const activePath =
    cursor && selected.has(cursor) ? cursor : [...selected].at(-1);
  const activeIndex = activePath
    ? visibleEntries.findIndex((e) => e.path === activePath)
    : -1;
  const activeShown = virtualizer
    .getVirtualItems()
    .some((item) => item.index === activeIndex);
  useFocusBack(scrollRef, !!creating || !!renaming);

  /** Moves to another row, or stretches the selection to it. */
  const moveBy = (step: number, stretch: boolean) => {
    const last = visibleEntries.length - 1;
    const next =
      activeIndex < 0 ? 0 : Math.max(0, Math.min(last, activeIndex + step));
    const from = visibleEntries.findIndex((e) => e.path === anchorPath);
    const anchor = stretch && from >= 0 ? from : next;
    setSelected(
      new Set(
        visibleEntries
          .slice(Math.min(anchor, next), Math.max(anchor, next) + 1)
          .map((e) => e.path),
      ),
    );
    setAnchorPath(visibleEntries[anchor].path);
    setCursor(visibleEntries[next].path);
    virtualizer.scrollToIndex(next, { align: "auto" });
  };

  const clearSelection = () => {
    setSelected(new Set());
    setAnchorPath(null);
  };

  /** What a key does here, or nothing when that is not possible. */
  const keyAction = (event: React.KeyboardEvent): (() => void) | undefined => {
    const targets = selectedEntries();
    const one = targets.length === 1 ? targets[0] : undefined;
    const mod = event.metaKey || event.ctrlKey;
    const trash = targets.length > 0 ? () => trashEntries(targets) : undefined;
    const up = parentPath && !mod ? goUp : undefined;
    const actions: Record<string, (() => void) | undefined> = {
      ArrowUp: event.altKey ? up : undefined,
      Backspace: mod ? trash : up,
      Delete: trash,
      Enter: one && (() => openEntry(one)),
      F2: one && (() => startRename(one)),
      F5: refresh,
    };
    if (mod && shortcutKey(event) === "a" && visibleEntries.length > 0) {
      return () => setSelected(new Set(visibleEntries.map((e) => e.path)));
    }
    return actions[event.key];
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement;
    // Inline editors handle their own keys, and buttons their own press.
    if (target.tagName === "INPUT") return;
    const press = event.key === "Enter" || event.key === " ";
    if (press && target.closest("button")) return;
    if (event.key === "Escape") return clearSelection();

    const count = visibleEntries.length;
    const steps: Record<string, number> = {
      ArrowDown: 1,
      ArrowUp: -1,
      ...pageSteps(event.currentTarget as HTMLElement, count, 1),
    };
    const step = event.altKey ? undefined : steps[event.key];
    const action =
      step !== undefined && count > 0
        ? () => moveBy(step, event.shiftKey)
        : keyAction(event);
    if (!action) return;
    event.preventDefault();
    action();
  };

  const showPaneOverlay = dropTarget?.kind === "pane";

  // Pinned ".." entry (Termius-style): double-click goes up, and remote
  // items dropped on it download into the parent folder.
  const parentEntry: LocalFileEntry | null = parentPath
    ? {
        name: "..",
        path: parentPath,
        type: "directory",
        size: 0,
        hidden: false,
      }
    : null;
  const isParentDropTarget =
    !!parentEntry &&
    dropTarget?.kind === "folder" &&
    dropTarget.path === parentEntry.path;

  const sortIndicator = (field: LocalSortField) =>
    sortBy === field ? (
      sortOrder === "asc" ? (
        <ArrowUp className="size-3" />
      ) : (
        <ArrowDown className="size-3" />
      )
    ) : null;

  return {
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
    rowIds,
    activeIndex,
    activeShown,
    showPaneOverlay,
    parentEntry,
    isParentDropTarget,
    sortIndicator,
    onClose,
    onUploadToRemote,
  };
}

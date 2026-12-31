import { useTranslation } from "@/app-api";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import {
  addFolderShortcut,
  getFolderShortcuts,
  removeFolderShortcut,
} from "../api/file-manager-data-api";
import { getSSHHosts } from "../api/hosts";
import {
  browseSSHDirectory,
  ensureSSHSessionForHost,
  getSSHStatus,
  type HostConnectionState,
} from "../api/ssh-file-operations-api";
import {
  getTransferMethodPreview,
  getTransferRecent,
  type TransferDestination,
  type TransferMethodPreference,
  type TransferMethodPreview,
} from "../api/transfer-api";
import { canBrowseFiles } from "../host-settings";
import type { SSHHost } from "../host-types";

interface FileItem {
  name: string;
  type: "file" | "directory" | "link";
  path: string;
}

interface BrowseEntry {
  name: string;
  path: string;
}

interface FolderShortcutEntry {
  id: number;
  name: string;
  path: string;
}

export interface TransferToHostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: FileItem[];
  move: boolean;
  sourceHost: SSHHost;
  sourceSessionId: string | null;
  onConfirm: (
    destSessionId: string,
    destHostId: number,
    destPath: string,
    destPathLabel: string,
    methodPreference: TransferMethodPreference,
    parallelSegmentCount?: number,
  ) => void;
}

export function formatTruncatedDestination(
  hostLabel: string,
  path: string,
): string {
  const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  if (normalized === "/") {
    return `${hostLabel}: /`;
  }

  const segments = normalized.split("/").filter(Boolean);
  const pathPart =
    segments.length <= 2
      ? `/${segments.join("/")}`
      : `.../${segments.slice(-2).join("/")}`;

  return `${hostLabel}: ${pathPart}`;
}

function longestCommonPrefix(strings: string[]): string {
  if (strings.length === 0) return "";
  let prefix = strings[0];
  for (let i = 1; i < strings.length; i++) {
    while (!strings[i].startsWith(prefix)) {
      prefix = prefix.slice(0, -1);
      if (!prefix) return "";
    }
  }
  return prefix;
}

function splitPathForCompletion(
  fullPath: string,
  cursorPos: number,
): { dirPath: string; partial: string; replaceStart: number } {
  const beforeCursor = fullPath.slice(0, cursorPos);
  const lastSlash = beforeCursor.lastIndexOf("/");
  if (lastSlash === -1) {
    return { dirPath: "/", partial: beforeCursor, replaceStart: 0 };
  }
  const dirPath = beforeCursor.slice(0, lastSlash) || "/";
  const partial = beforeCursor.slice(lastSlash + 1);
  return { dirPath, partial, replaceStart: lastSlash + 1 };
}

export function connectionLabel(
  state: HostConnectionState,
  t: (key: string) => string,
): string {
  switch (state) {
    case "ready":
      return t("transfer.hostReady");
    case "connecting":
      return t("transfer.hostConnecting");
    case "auth_required":
      return t("transfer.hostAuthRequired");
    case "error":
      return t("transfer.hostConnectionFailed");
    default:
      return t("transfer.hostDisconnected");
  }
}

export function useTransferDestination({
  open,
  onOpenChange,
  files,
  move,
  sourceHost,
  sourceSessionId,
  onConfirm,
}: TransferToHostDialogProps) {
  const { t } = useTranslation();

  const [availableHosts, setAvailableHosts] = useState<SSHHost[]>([]);
  const [loadingHosts, setLoadingHosts] = useState(false);
  const [selectedHostId, setSelectedHostId] = useState<string>("");
  const [connectionStates, setConnectionStates] = useState<
    Record<number, HostConnectionState>
  >({});
  const [connectionErrors, setConnectionErrors] = useState<
    Record<number, string>
  >({});
  const [destPath, setDestPath] = useState("");
  const [shortcuts, setShortcuts] = useState<FolderShortcutEntry[]>([]);
  const [recents, setRecents] = useState<TransferDestination[]>([]);
  const [browsePath, setBrowsePath] = useState("/");
  const [browseEntries, setBrowseEntries] = useState<BrowseEntry[]>([]);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseStatus, setBrowseStatus] = useState<
    "ok" | "not_found" | "error" | "idle"
  >("idle");
  const skipDestBrowseSyncRef = useRef(false);
  const destPathDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const pendingBrowsePathRef = useRef<string | null>(null);
  const lastBrowseHostIdRef = useRef<number | null>(null);
  const destPathInputRef = useRef<HTMLInputElement>(null);
  /** Counts listings, so only the one asked for last is shown. */
  const browseSeqRef = useRef(0);
  const [methodPreference, setMethodPreference] =
    useState<TransferMethodPreference>("auto");
  const [parallelSegmentCount, setParallelSegmentCount] = useState("auto");
  const [methodPreview, setMethodPreview] =
    useState<TransferMethodPreview | null>(null);
  const [methodPreviewLoading, setMethodPreviewLoading] = useState(false);
  const [methodPreviewError, setMethodPreviewError] = useState<string | null>(
    null,
  );
  const [recentsCollapsed, setRecentsCollapsed] = useState(true);
  const methodPreviewLockKeyRef = useRef<string | null>(null);
  const archiveSourcePathsKey = useMemo(
    () => files.map((f) => f.path).join("\0"),
    [files],
  );

  const isSingleFile = files.length === 1 && files[0].type === "file";
  const isArchiveTransfer = !isSingleFile;

  const sourceLabel = useMemo(() => {
    if (files.length === 1) {
      return `${sourceHost.name || sourceHost.ip}:${files[0].path}`;
    }
    return `${sourceHost.name || sourceHost.ip}: ${t("transfer.itemsSummary", { count: files.length })}`;
  }, [files, sourceHost, t]);

  const selectedHost = availableHosts.find(
    (h) => h.id.toString() === selectedHostId,
  );

  const selectedConnectionState = selectedHost
    ? (connectionStates[selectedHost.id] ?? "disconnected")
    : "disconnected";

  const isHostReady = selectedConnectionState === "ready";

  const loadAvailableHosts = useCallback(async () => {
    setLoadingHosts(true);
    try {
      const hosts = await getSSHHosts();
      const candidates = hosts.filter(
        (h) => h.id !== sourceHost.id && canBrowseFiles(h),
      );
      setAvailableHosts(candidates);

      const initialStates: Record<number, HostConnectionState> = {};
      await Promise.all(
        candidates.map(async (host) => {
          try {
            const status = await getSSHStatus(host.id.toString());
            initialStates[host.id] = status?.connected
              ? "ready"
              : "disconnected";
          } catch {
            initialStates[host.id] = "disconnected";
          }
        }),
      );
      setConnectionStates(initialStates);
    } catch {
      setAvailableHosts([]);
    } finally {
      setLoadingHosts(false);
    }
  }, [sourceHost.id]);

  const ensureHostConnection = useCallback(
    async (host: SSHHost) => {
      setConnectionStates((prev) => ({ ...prev, [host.id]: "connecting" }));
      setConnectionErrors((prev) => {
        const next = { ...prev };
        delete next[host.id];
        return next;
      });

      const result = await ensureSSHSessionForHost(host);
      setConnectionStates((prev) => ({ ...prev, [host.id]: result.state }));
      const error = result.hostKey
        ? t(
            result.hostKey === "unverified"
              ? "fileManager.hostKeyUnverified"
              : "fileManager.hostKeyChanged",
          )
        : result.error;
      if (error) setConnectionErrors((prev) => ({ ...prev, [host.id]: error }));
    },
    [t],
  );

  const loadRecents = useCallback(async () => {
    if (!sourceHost.id) return;
    try {
      const recentData = await getTransferRecent(sourceHost.id);
      setRecents(recentData);
    } catch {
      setRecents([]);
    }
  }, [sourceHost.id]);

  const loadShortcutsForHost = useCallback(async (hostId: number) => {
    try {
      const data = await getFolderShortcuts(hostId);
      setShortcuts((Array.isArray(data) ? data : []) as FolderShortcutEntry[]);
    } catch {
      setShortcuts([]);
    }
  }, []);

  const syncDestPathFromBrowse = useCallback((path: string) => {
    skipDestBrowseSyncRef.current = true;
    setDestPath(path);
  }, []);

  const dropBrowse = useCallback(() => {
    browseSeqRef.current += 1;
    setBrowseLoading(false);
    setBrowsePath("/");
    setBrowseEntries([]);
    setBrowseStatus("idle");
  }, []);

  const loadBrowseDirectory = useCallback(
    async (sessionId: string, path: string, syncDest = true) => {
      const seq = ++browseSeqRef.current;
      setBrowseLoading(true);
      try {
        const result = await browseSSHDirectory(sessionId, path);
        if (seq !== browseSeqRef.current) return;

        if (result.status === "ok") {
          const dirs = result.files
            .filter(
              (entry) =>
                entry.type === "directory" &&
                entry.name !== "." &&
                entry.name !== "..",
            )
            .map((entry) => {
              const base = result.path.endsWith("/")
                ? result.path.slice(0, -1)
                : result.path;
              const childPath =
                base === "/" ? `/${entry.name}` : `${base}/${entry.name}`;
              return { name: entry.name, path: childPath };
            })
            .sort((a, b) => a.name.localeCompare(b.name));

          setBrowsePath(result.path);
          setBrowseEntries(dirs);
          setBrowseStatus("ok");
          if (syncDest) {
            syncDestPathFromBrowse(result.path);
          }
        } else if (result.status === "not_found") {
          setBrowsePath(result.path);
          setBrowseEntries([]);
          setBrowseStatus("not_found");
          if (syncDest) {
            syncDestPathFromBrowse(result.path);
          }
        } else {
          setBrowseEntries([]);
          setBrowseStatus("error");
        }
      } catch {
        if (seq !== browseSeqRef.current) return;
        setBrowseEntries([]);
        setBrowseStatus("error");
      } finally {
        if (seq === browseSeqRef.current) setBrowseLoading(false);
      }
    },
    [syncDestPathFromBrowse],
  );

  useEffect(() => {
    if (open) {
      void loadAvailableHosts();
      void loadRecents();
      setSelectedHostId("");
      setDestPath("");
      setShortcuts([]);
      dropBrowse();
      setConnectionErrors({});
      setMethodPreference("auto");
      setParallelSegmentCount("2");
      setMethodPreview(null);
      setMethodPreviewError(null);
      methodPreviewLockKeyRef.current = null;
      setRecentsCollapsed(true);
      pendingBrowsePathRef.current = null;
      lastBrowseHostIdRef.current = null;
    }
  }, [open, loadAvailableHosts, loadRecents, dropBrowse]);

  useEffect(() => {
    if (!open || !selectedHost?.id) {
      setShortcuts([]);
      return;
    }
    void loadShortcutsForHost(selectedHost.id);
  }, [open, selectedHost?.id, loadShortcutsForHost]);

  useEffect(() => {
    if (!selectedHost || !isHostReady) return;

    const hostId = selectedHost.id;
    if (lastBrowseHostIdRef.current === hostId) return;

    const path = pendingBrowsePathRef.current ?? (destPath.trim() || "/");
    pendingBrowsePathRef.current = null;
    lastBrowseHostIdRef.current = hostId;
    void loadBrowseDirectory(hostId.toString(), path);
  }, [selectedHost, isHostReady, destPath, loadBrowseDirectory]);

  useEffect(() => {
    if (selectedHost && selectedConnectionState === "disconnected") {
      void ensureHostConnection(selectedHost);
    }
  }, [selectedHost, selectedConnectionState, ensureHostConnection]);

  useEffect(() => {
    if (!selectedHost || !isHostReady || !open) return;

    if (skipDestBrowseSyncRef.current) {
      skipDestBrowseSyncRef.current = false;
      return;
    }

    const typed = destPath.trim();
    if (!typed) return;

    if (destPathDebounceRef.current) {
      clearTimeout(destPathDebounceRef.current);
    }

    destPathDebounceRef.current = setTimeout(() => {
      void loadBrowseDirectory(selectedHost.id.toString(), typed, false);
    }, 400);

    return () => {
      if (destPathDebounceRef.current) {
        clearTimeout(destPathDebounceRef.current);
      }
    };
  }, [destPath, selectedHost, isHostReady, open, loadBrowseDirectory]);

  const hostName = (hostId: number) =>
    availableHosts.find((h) => h.id === hostId)?.name ||
    availableHosts.find((h) => h.id === hostId)?.ip ||
    hostId.toString();

  const handleSelectDestination = (destHostId: number, path: string) => {
    pendingBrowsePathRef.current = path;
    setSelectedHostId(destHostId.toString());
    setDestPath(path);
    const host = availableHosts.find((h) => h.id === destHostId);
    if (host && connectionStates[host.id] === "ready") {
      lastBrowseHostIdRef.current = host.id;
      void loadBrowseDirectory(host.id.toString(), path);
    } else {
      lastBrowseHostIdRef.current = null;
    }
  };

  useEffect(() => {
    if (!open || !isArchiveTransfer || !sourceSessionId) {
      if (!open || !isArchiveTransfer) {
        setMethodPreview(null);
        setMethodPreviewError(null);
        methodPreviewLockKeyRef.current = null;
      }
      return;
    }

    const lockKey = `${archiveSourcePathsKey}|${methodPreference}|${selectedHost?.id}|${destPath.trim() || browsePath}`;
    if (methodPreviewLockKeyRef.current === lockKey) {
      return;
    }

    if (!selectedHost || !isHostReady) {
      return;
    }

    const sourcePaths = files.map((f) => f.path);
    const previewPath =
      (destPath.trim() || browsePath || "/").replace(/\/+$/, "") || "/";

    let cancelled = false;
    setMethodPreviewLoading(true);
    setMethodPreviewError(null);

    void getTransferMethodPreview(
      sourceSessionId,
      sourcePaths,
      selectedHost.id.toString(),
      previewPath,
      methodPreference,
    )
      .then((preview) => {
        if (!cancelled) {
          setMethodPreview(preview);
          methodPreviewLockKeyRef.current = lockKey;
        }
      })
      .catch((err: { message?: string }) => {
        if (!cancelled) {
          setMethodPreview(null);
          setMethodPreviewError(err.message ?? "Preview failed");
        }
      })
      .finally(() => {
        if (!cancelled) setMethodPreviewLoading(false);
      });

    return () => {
      cancelled = true;
      // The next run may return early, so it must not inherit the spinner.
      setMethodPreviewLoading(false);
    };
  }, [
    open,
    isArchiveTransfer,
    sourceSessionId,
    selectedHost,
    isHostReady,
    archiveSourcePathsKey,
    methodPreference,
    destPath,
    browsePath,
    files,
  ]);

  const handleHostChange = (hostId: string) => {
    setSelectedHostId(hostId);
    dropBrowse();
    setDestPath("");
    setShortcuts([]);
    setMethodPreview(null);
    setMethodPreviewError(null);
    methodPreviewLockKeyRef.current = null;
    pendingBrowsePathRef.current = null;
    lastBrowseHostIdRef.current = null;
  };

  const handleBrowseInto = (path: string) => {
    if (!selectedHost || !isHostReady) return;
    void loadBrowseDirectory(selectedHost.id.toString(), path, true);
  };

  const handleBrowseUp = () => {
    if (!selectedHost || !isHostReady || browsePath === "/") return;
    const trimmed = browsePath.replace(/\/+$/, "");
    const idx = trimmed.lastIndexOf("/");
    const parent = idx <= 0 ? "/" : trimmed.substring(0, idx);
    void loadBrowseDirectory(selectedHost.id.toString(), parent, true);
  };

  const formatBrowsePathLabel = (path: string): string => {
    const normalized = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
    if (normalized === "/") return "/";
    const segments = normalized.split("/").filter(Boolean);
    if (segments.length <= 3) return normalized;
    return `.../${segments.slice(-2).join("/")}`;
  };

  const handleAddShortcut = async () => {
    if (!selectedHost || !destPath.trim()) {
      return;
    }

    const trimmedPath = destPath.trim();
    if (shortcuts.some((entry) => entry.path === trimmedPath)) {
      return;
    }

    const folderName = trimmedPath.split("/").pop() || trimmedPath;
    try {
      await addFolderShortcut(selectedHost.id, trimmedPath, folderName);
      await loadShortcutsForHost(selectedHost.id);
      toast.success(
        t("fileManager.shortcutAddedSuccessfully", { name: folderName }),
      );
    } catch {
      /* toast handled by API */
    }
  };

  const handleRemoveShortcut = async (path: string) => {
    if (!selectedHost) return;
    try {
      await removeFolderShortcut(selectedHost.id, path);
      await loadShortcutsForHost(selectedHost.id);
      const folderName = path.split("/").pop() || path;
      toast.success(t("fileManager.removedShortcut", { name: folderName }));
    } catch {
      /* toast handled by API */
    }
  };

  const handleDestPathKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (
      event.key !== "Tab" ||
      event.shiftKey ||
      !selectedHost ||
      !isHostReady
    ) {
      return;
    }

    event.preventDefault();
    const input = destPathInputRef.current;
    if (!input) return;

    const currentPath = input.value;
    const cursorPos = input.selectionStart ?? currentPath.length;
    const { dirPath, partial, replaceStart } = splitPathForCompletion(
      currentPath,
      cursorPos,
    );
    if (!partial) return;

    void browseSSHDirectory(selectedHost.id.toString(), dirPath).then(
      (result) => {
        // More was typed while the folder was listed.
        if (input.value !== currentPath || result.status !== "ok") return;

        const dirNames = result.files
          .filter(
            (entry) =>
              entry.type === "directory" &&
              entry.name !== "." &&
              entry.name !== "..",
          )
          .map((entry) => entry.name);

        const matches = dirNames.filter((name) => name.startsWith(partial));
        if (matches.length === 0) return;

        let completedName: string;
        let appendSlash = false;
        if (matches.length === 1) {
          completedName = matches[0];
          appendSlash = true;
        } else {
          completedName = longestCommonPrefix(matches);
          if (completedName.length <= partial.length) return;
          appendSlash = matches.every((name) => name === completedName);
        }

        const suffix = currentPath.slice(cursorPos);
        const newPath =
          currentPath.slice(0, replaceStart) +
          completedName +
          (appendSlash ? "/" : "") +
          suffix;
        const newCursor =
          replaceStart + completedName.length + (appendSlash ? 1 : 0);

        skipDestBrowseSyncRef.current = true;
        setDestPath(newPath);
        requestAnimationFrame(() => {
          input.setSelectionRange(newCursor, newCursor);
        });
      },
    );
  };

  const buildDestPath = (): string => {
    const base = destPath.replace(/\/+$/, "") || "/";
    if (isSingleFile) {
      return base.endsWith("/")
        ? `${base}${files[0].name}`
        : `${base}/${files[0].name}`;
    }
    return base;
  };

  const handleConfirm = () => {
    if (!selectedHost || !destPath.trim() || !isHostReady) return;
    const fullPath = buildDestPath();
    onConfirm(
      selectedHost.id.toString(),
      selectedHost.id,
      fullPath,
      destPath.trim(),
      methodPreference,
      parallelSegmentCount === "auto"
        ? undefined
        : Math.max(1, Math.min(8, parseInt(parallelSegmentCount, 10))),
    );
    onOpenChange(false);
  };

  return {
    t,
    availableHosts,
    loadingHosts,
    selectedHostId,
    connectionErrors,
    destPath,
    setDestPath,
    shortcuts,
    recents,
    browsePath,
    browseEntries,
    browseLoading,
    browseStatus,
    destPathInputRef,
    methodPreference,
    setMethodPreference,
    parallelSegmentCount,
    setParallelSegmentCount,
    methodPreview,
    methodPreviewLoading,
    methodPreviewError,
    recentsCollapsed,
    setRecentsCollapsed,
    isArchiveTransfer,
    sourceLabel,
    selectedHost,
    selectedConnectionState,
    isHostReady,
    hostName,
    handleSelectDestination,
    handleHostChange,
    handleBrowseInto,
    handleBrowseUp,
    formatBrowsePathLabel,
    handleAddShortcut,
    handleRemoveShortcut,
    handleDestPathKeyDown,
    handleConfirm,
    open,
    onOpenChange,
    files,
    move,
  };
}

import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { waitsForPerson } from "@/components/connection/connection-reason";
import { listSSHFiles, resolveSSHPath } from "./api/ssh-file-operations-api";
import { filterAndSortFiles } from "./file-list.ts";
import {
  invalidateCachedFileList,
  peekCachedFileList,
} from "./lib/file-list-request-cache";
import { readListError } from "./lib/list-error";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";
import { useFolderNavigation } from "./useFolderNavigation";
import { useFolderSizes } from "./useFolderSizes";
import { useHostDiskInfo } from "./useHostDiskInfo";
import { useListingPrefetch } from "./useListingPrefetch";

const RECONNECT_DELAYS = [1000, 2000, 3000, 5000, 5000];
const REFRESH_DEBOUNCE_MS = 500;

export function useFilesDirectory(
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
) {
  const {
    sshSessionIdRef,
    paneVisibleRef,
    directoryPrefetchRef,
    sshSessionId,
    currentPath,
    currentPathRef,
    foregroundDirectoryLoadsRef,
    isFtp,
    files,
    directoryRequestRef,
    setCurrentPath,
    lastPathChangeRef,
    currentLoadingPathRef,
    setFiles,
    keepSelection,
    setIsLoading,
    setPrefetchListing,
    setNavHistory,
    lastSuccessfulPathRef,
    setListError,
    sudoDialogOpen,
    setPendingSudoOperation,
    setSudoDialogOpen,
    t,
    currentHost,
    setIsReconnecting,
    initialLoadDoneRef,
    pathChangeTimerRef,
    setLastRefreshTime,
    lastRefreshTime,
    searchQuery,
    searchScope,
    sortBy,
    sortOrder,
  } = stateActions;
  const { ensureSSHConnection, handleCloseWithError } = sessionActions;
  useListingPrefetch(stateActions);
  useHostDiskInfo(stateActions);
  const dirSizes = useFolderSizes(files, sshSessionId, isFtp);

  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const reconnecting = useRef(false);
  const latestLoad = useRef<
    ((path: string, forceRefresh?: boolean) => Promise<boolean>) | null
  >(null);

  /**
   * Connects again after a drop, one try at a time, then reads whatever folder
   * is on screen by then.
   */
  const reconnect = async (reason: string, forceRefresh: boolean) => {
    if (reconnecting.current) return;
    reconnecting.current = true;
    try {
      for (const delay of RECONNECT_DELAYS) {
        await new Promise((resolve) => setTimeout(resolve, delay));
        if (closed.current) return;
        try {
          await ensureSSHConnection();
        } catch (error) {
          // More tries with a refused login can lock the account, and a new key waits for an answer.
          if (waitsForPerson(error)) break;
          continue;
        }
        setIsReconnecting(false);
        void latestLoad.current?.(currentPathRef.current, forceRefresh);
        return;
      }
      setIsReconnecting(false);
      handleCloseWithError(
        t("fileManager.failedToLoadDirectory") + ": " + reason,
      );
    } finally {
      reconnecting.current = false;
    }
  };

  const askForSudo = (path: string, failed: boolean) => {
    const previousPath = lastSuccessfulPathRef.current;
    lastPathChangeRef.current = previousPath;
    setCurrentPath((current) => (current === path ? previousPath : current));
    if (!sudoDialogOpen) {
      setPendingSudoOperation({ type: "navigate", path });
      setSudoDialogOpen(true);
    }
    toast.error(
      t(failed ? "fileManager.sudoAuthFailed" : "fileManager.permissionDenied"),
    );
  };

  const onListFailed = (
    error: unknown,
    path: string,
    forceRefresh: boolean,
  ) => {
    const failure = readListError(error);
    if (failure.needsSudo) {
      askForSudo(path, failure.sudoFailed);
    } else if (failure.connectionLost) {
      if (!currentHost) return;
      setIsReconnecting(true);
      setIsLoading(false);
      currentLoadingPathRef.current = "";
      void reconnect(failure.message, forceRefresh);
    } else {
      // Shown in place of the list, so a folder that failed never looks
      // empty, on the first load too.
      setFiles([]);
      // What was picked before is off screen and must not be acted on.
      keepSelection([]);
      setListError(failure.message);
      if (!initialLoadDoneRef.current) return;
      toast.error(
        failure.denied
          ? t("fileManager.permissionDenied")
          : t("fileManager.failedToLoadDirectory") + ": " + failure.message,
      );
    }
  };

  const loadDirectory = useCallback(
    async (path: string, forceRefresh = false): Promise<boolean> => {
      if (!sshSessionId) {
        return false;
      }
      const requestId = ++directoryRequestRef.current;
      const scheduler = directoryPrefetchRef.current;
      foregroundDirectoryLoadsRef.current += 1;
      scheduler?.setForeground(true);

      let resolvedPath = path;
      try {
        if (path.includes("$") || path.startsWith("~")) {
          resolvedPath = await resolveSSHPath(sshSessionId, path);
          if (directoryRequestRef.current !== requestId) return false;
          if (resolvedPath !== path) {
            setCurrentPath(resolvedPath);
            lastPathChangeRef.current = resolvedPath;
          }
        }

        currentLoadingPathRef.current = resolvedPath;
        const cached = peekCachedFileList(sshSessionId, resolvedPath);
        if (cached) {
          setFiles(cached.files);
          keepSelection(cached.files);
        }
        setIsLoading(!cached);

        const fresh = forceRefresh
          ? null
          : peekCachedFileList(sshSessionId, resolvedPath, 5_000);
        const response =
          fresh ??
          (await listSSHFiles(sshSessionId, resolvedPath, {
            force: forceRefresh || cached !== null,
          }));

        if (directoryRequestRef.current !== requestId) {
          return false;
        }

        const files = Array.isArray(response)
          ? response
          : response?.files || [];

        setFiles(files);
        const listedPath = response.path || resolvedPath;
        setPrefetchListing({
          sessionId: sshSessionId,
          path: listedPath,
          files,
        });
        if (listedPath !== path) {
          setCurrentPath(listedPath);
          setNavHistory((history) =>
            history.map((entry) => (entry === path ? listedPath : entry)),
          );
        }
        lastSuccessfulPathRef.current = listedPath;
        setListError(null);
        keepSelection(files);
        return true;
      } catch (error: unknown) {
        if (directoryRequestRef.current === requestId) {
          onListFailed(error, resolvedPath, forceRefresh);
        }
        return false;
      } finally {
        foregroundDirectoryLoadsRef.current -= 1;
        scheduler?.setForeground(
          foregroundDirectoryLoadsRef.current > 0 || !paneVisibleRef.current,
        );
        if (directoryRequestRef.current === requestId) {
          setIsLoading(false);
          currentLoadingPathRef.current = "";
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the rest are refs, setters and ensureSSHConnection, which changes every render
    [sshSessionId, keepSelection, t, sudoDialogOpen, currentHost],
  );

  latestLoad.current = loadDirectory;

  const debouncedLoadDirectory = useCallback(
    (path: string, force?: boolean) => {
      if (pathChangeTimerRef.current) {
        clearTimeout(pathChangeTimerRef.current);
      }

      pathChangeTimerRef.current = setTimeout(() => {
        if ((force || path !== lastPathChangeRef.current) && sshSessionId) {
          lastPathChangeRef.current = path;
          loadDirectory(path);
        }
      }, 0);
    },
    [sshSessionId, loadDirectory, lastPathChangeRef, pathChangeTimerRef],
  );

  const { navigateTo, goBack, goForward, goUp } = useFolderNavigation(
    stateActions,
    loadDirectory,
  );

  useEffect(() => {
    if (sshSessionId && currentPath) {
      if (!initialLoadDoneRef.current) {
        initialLoadDoneRef.current = true;
        lastPathChangeRef.current = currentPath;
        return;
      }

      debouncedLoadDirectory(currentPath);
    }

    return () => {
      if (pathChangeTimerRef.current) {
        clearTimeout(pathChangeTimerRef.current);
      }
    };
  }, [
    sshSessionId,
    currentPath,
    debouncedLoadDirectory,
    initialLoadDoneRef,
    lastPathChangeRef,
    pathChangeTimerRef,
  ]);

  const refreshTrailingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const handleRefreshDirectory = useCallback(() => {
    const now = Date.now();
    // Mutations must always drop stale snapshots, even when the read is throttled.
    if (sshSessionId) invalidateCachedFileList(sshSessionId, currentPath);
    const sessionAtSchedule = sshSessionId;
    const run = () => {
      refreshTrailingTimerRef.current = null;
      // A navigation or session change since scheduling makes this read stale.
      if (
        currentPathRef.current !== currentPath ||
        sshSessionIdRef.current !== sessionAtSchedule
      )
        return;
      setLastRefreshTime(Date.now());
      // Force reset loading state to ensure refresh is not blocked
      setIsLoading(false);
      currentLoadingPathRef.current = "";
      loadDirectory(currentPath, true);
    };

    if (now - lastRefreshTime < REFRESH_DEBOUNCE_MS) {
      // Trailing forced read so the post-mutation listing is never skipped.
      if (refreshTrailingTimerRef.current)
        clearTimeout(refreshTrailingTimerRef.current);
      refreshTrailingTimerRef.current = setTimeout(
        run,
        REFRESH_DEBOUNCE_MS - (now - lastRefreshTime),
      );
      return;
    }
    run();
  }, [
    currentPath,
    lastRefreshTime,
    loadDirectory,
    sshSessionId,
    currentLoadingPathRef,
    currentPathRef,
    setIsLoading,
    setLastRefreshTime,
    sshSessionIdRef,
  ]);

  useEffect(
    () => () => {
      if (refreshTrailingTimerRef.current)
        clearTimeout(refreshTrailingTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ hostId: number; path: string }>)
        .detail;
      if (!detail || !currentHost?.id) return;
      if (detail.hostId === currentHost.id) {
        handleRefreshDirectory();
      }
    };
    window.addEventListener("file-manager:refresh", handler);
    return () => window.removeEventListener("file-manager:refresh", handler);
  }, [currentHost?.id, handleRefreshDirectory]);

  const filteredFiles = useMemo(
    // A wider search has its own results, so the folder stays whole.
    () =>
      filterAndSortFiles(
        files,
        searchScope === "folder" ? searchQuery : "",
        sortBy,
        sortOrder,
        dirSizes,
      ),
    [files, searchQuery, searchScope, sortBy, sortOrder, dirSizes],
  );
  return {
    handleRefreshDirectory,
    navigateTo,
    loadDirectory,
    goBack,
    goForward,
    goUp,
    filteredFiles,
    dirSizes,
  };
}

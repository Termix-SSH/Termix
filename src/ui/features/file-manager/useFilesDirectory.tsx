import { invokeAction } from "@/app-api";
import { runAdaptiveBackgroundTask } from "@/lib/adaptive-resource-budget";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { getDirectorySizes } from "./api/properties-api";
import { listSSHFiles, resolveSSHPath } from "./api/ssh-file-operations-api";
import { type HostDiskInfo } from "./disk-info";
import { filterAndSortFiles } from "./file-list.ts";
import { runWithConcurrency } from "./local-transfer-utils";
import { createDirectoryPrefetch } from "./lib/directory-prefetch";
import {
  invalidateCachedFileList,
  peekCachedFileList,
} from "./lib/file-list-request-cache";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";

export function useFilesDirectory(
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
) {
  const {
    sshSessionIdRef,
    paneVisibleRef,
    directoryPrefetchRef,
    isVisible,
    prefetchListing,
    sshSessionId,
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
    navIndex,
    setNavIndex,
    externalPath,
    onPathChange,
    currentPath,
    navHistory,
    paneRootRef,
    setLastRefreshTime,
    lastRefreshTime,
    setDiskInfo,
    searchQuery,
    searchScope,
    sortBy,
    sortOrder,
  } = stateActions;
  const { ensureSSHConnection, handleCloseWithError } = sessionActions;

  useEffect(() => {
    const scheduler = createDirectoryPrefetch({
      read: (path) => {
        const sessionId = sshSessionIdRef.current;
        return sessionId && paneVisibleRef.current
          ? listSSHFiles(sessionId, path, { prefetch: true })
          : Promise.resolve();
      },
      isCached: (path) => {
        const sessionId = sshSessionIdRef.current;
        return (
          !sessionId || peekCachedFileList(sessionId, path, 5_000) !== null
        );
      },
      run: (task) =>
        paneVisibleRef.current &&
        runAdaptiveBackgroundTask("network", "directory-list", task),
    });
    scheduler.setForeground(true);
    directoryPrefetchRef.current = scheduler;
    return () => {
      scheduler.dispose();
      directoryPrefetchRef.current = null;
    };
  }, [directoryPrefetchRef, paneVisibleRef, sshSessionIdRef]);

  useEffect(() => {
    directoryPrefetchRef.current?.setForeground(true);
    if (
      !isVisible ||
      prefetchListing?.sessionId !== sshSessionId ||
      prefetchListing?.path !== currentPathRef.current ||
      foregroundDirectoryLoadsRef.current > 0
    )
      return;
    directoryPrefetchRef.current?.setForeground(false);
    directoryPrefetchRef.current?.predict(
      prefetchListing.path,
      prefetchListing.files,
    );
  }, [
    prefetchListing,
    sshSessionId,
    isVisible,
    currentPathRef,
    directoryPrefetchRef,
    foregroundDirectoryLoadsRef,
  ]);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  const [dirSizes, setDirSizes] = useState<Record<string, number | null>>({});

  // Folder sizes arrive in the background; undefined = pending, null = unavailable.
  useEffect(() => {
    setDirSizes({});
    if (!sshSessionId || isFtp) return;
    const dirs = files
      .filter((f) => f.type === "directory")
      .map((f) => f.path)
      // Sizes in the root folder would read the whole system.
      .filter((p) => p.lastIndexOf("/") > 0);
    if (dirs.length === 0) return;
    let cancelled = false;
    const chunks: string[][] = [];
    for (let i = 0; i < dirs.length; i += 10)
      chunks.push(dirs.slice(i, i + 10));
    void runWithConcurrency(chunks, 2, async (chunk) => {
      const sizes = await getDirectorySizes(sshSessionId, chunk, {
        listing: true,
      }).catch(() => ({}) as Record<string, number>);
      const settled = Object.fromEntries(
        chunk.map((p) => [p, sizes[p] ?? null]),
      );
      if (!cancelled) setDirSizes((prev) => ({ ...prev, ...settled }));
    });
    return () => {
      cancelled = true;
    };
  }, [files, sshSessionId, isFtp]);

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
        if (listedPath !== resolvedPath) {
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
          // ApiError has .status directly; raw axios errors have .response.status
          const apiError = error as {
            status?: number;
            code?: string;
            response?: {
              status?: number;
              data?: {
                needsSudo?: boolean;
                error?: string;
                sudoFailed?: boolean;
                disconnected?: boolean;
                listFailed?: boolean;
              };
            };
            message?: string;
          };

          const httpStatus = apiError.status ?? apiError.response?.status;

          if (apiError.response?.data?.needsSudo) {
            const previousPath = lastSuccessfulPathRef.current;
            lastPathChangeRef.current = previousPath;
            setCurrentPath((current) =>
              current === resolvedPath ? previousPath : current,
            );
            if (!sudoDialogOpen) {
              setPendingSudoOperation({ type: "navigate", path: resolvedPath });
              setSudoDialogOpen(true);
            }

            if (apiError.response.data.sudoFailed) {
              toast.error(t("fileManager.sudoAuthFailed"));
            } else {
              toast.error(t("fileManager.permissionDenied"));
            }
            return false;
          }

          const errorMessage =
            apiError.response?.data?.error || apiError.message || String(error);

          // The host answered, but not with a listing: not a lost connection.
          const listFailed = apiError.response?.data?.listFailed === true;
          const isConnectionError =
            !listFailed &&
            // 500s from the file manager are SSH channel/session errors
            (httpStatus === 500 ||
              httpStatus === 503 ||
              apiError.response?.data?.disconnected === true ||
              errorMessage?.includes("channel open failure") ||
              errorMessage?.includes("open failed") ||
              errorMessage?.includes("SSH connection not established") ||
              errorMessage?.includes("SSH session") ||
              errorMessage?.toLowerCase().includes("not connected"));

          if (isConnectionError && sshSessionId && currentHost) {
            setIsReconnecting(true);
            setIsLoading(false);
            currentLoadingPathRef.current = "";

            void (async () => {
              const delays = [1000, 2000, 3000, 5000, 5000];
              for (let attempt = 0; attempt < delays.length; attempt++) {
                await new Promise((r) => setTimeout(r, delays[attempt]));
                if (closed.current) return;
                try {
                  await ensureSSHConnection();
                  setIsReconnecting(false);
                  loadDirectory(resolvedPath, forceRefresh);
                  return;
                } catch {
                  // keep retrying
                }
              }
              setIsReconnecting(false);
              handleCloseWithError(
                t("fileManager.failedToLoadDirectory") + ": " + errorMessage,
              );
            })();

            return false;
          }
          if (!isConnectionError) {
            // Shown in place of the list, so a folder that failed never
            // looks empty, on the first load too.
            setFiles([]);
            setListError(errorMessage);
          }
          if (!isConnectionError && initialLoadDoneRef.current) {
            const isPermissionDenied =
              httpStatus === 403 ||
              errorMessage?.toLowerCase().includes("permission denied") ||
              errorMessage?.toLowerCase().includes("eacces");
            if (isPermissionDenied) {
              toast.error(t("fileManager.permissionDenied"));
            } else {
              toast.error(
                t("fileManager.failedToLoadDirectory") + ": " + errorMessage,
              );
            }
          }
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

  const navigateTo = useCallback(
    (path: string) => {
      directoryPrefetchRef.current?.setForeground(
        path !== currentPathRef.current,
      );
      directoryRequestRef.current += 1;
      const cached = sshSessionId
        ? peekCachedFileList(sshSessionId, path)
        : null;
      if (cached) setFiles(cached.files);
      setIsLoading(!!sshSessionId && !cached);
      setCurrentPath(path);
      setNavHistory((prev) => {
        const next = [...prev.slice(0, navIndex + 1), path];
        setNavIndex(next.length - 1);
        return next;
      });
    },
    [
      navIndex,
      sshSessionId,
      currentPathRef,
      directoryPrefetchRef,
      directoryRequestRef,
      setCurrentPath,
      setFiles,
      setIsLoading,
      setNavHistory,
      setNavIndex,
    ],
  );

  useEffect(() => {
    if (!externalPath || externalPath.path === currentPathRef.current) return;
    navigateTo(externalPath.path);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new external path should move the view
  }, [externalPath]);

  const onPathChangeRef = useRef(onPathChange);
  onPathChangeRef.current = onPathChange;
  useEffect(() => {
    onPathChangeRef.current?.(currentPath);
  }, [currentPath]);

  const goBack = useCallback(() => {
    if (navIndex > 0) {
      directoryPrefetchRef.current?.setForeground(true);
      directoryRequestRef.current += 1;
      const newIndex = navIndex - 1;
      const path = navHistory[newIndex];
      const cached = sshSessionId
        ? peekCachedFileList(sshSessionId, path)
        : null;
      if (cached) setFiles(cached.files);
      setIsLoading(!!sshSessionId && !cached);
      setNavIndex(newIndex);
      setCurrentPath(path);
    }
  }, [
    navIndex,
    navHistory,
    sshSessionId,
    directoryPrefetchRef,
    directoryRequestRef,
    setCurrentPath,
    setFiles,
    setIsLoading,
    setNavIndex,
  ]);

  const goForward = useCallback(() => {
    if (navIndex < navHistory.length - 1) {
      directoryPrefetchRef.current?.setForeground(true);
      directoryRequestRef.current += 1;
      const newIndex = navIndex + 1;
      const path = navHistory[newIndex];
      const cached = sshSessionId
        ? peekCachedFileList(sshSessionId, path)
        : null;
      if (cached) setFiles(cached.files);
      setIsLoading(!!sshSessionId && !cached);
      setNavIndex(newIndex);
      setCurrentPath(path);
    }
  }, [
    navIndex,
    navHistory,
    sshSessionId,
    directoryPrefetchRef,
    directoryRequestRef,
    setCurrentPath,
    setFiles,
    setIsLoading,
    setNavIndex,
  ]);

  useEffect(() => {
    const ownsMouseNavigation = (event: MouseEvent) =>
      paneVisibleRef.current &&
      (event.button === 3 || event.button === 4) &&
      event.target instanceof Node &&
      !!paneRootRef.current?.contains(event.target);
    const handleMouseNavigation = (event: MouseEvent) => {
      if (!ownsMouseNavigation(event)) return;
      event.preventDefault();
      if (event.button === 3) goBack();
      else goForward();
    };
    const preventBrowserMouseNavigation = (event: MouseEvent) => {
      if (ownsMouseNavigation(event)) event.preventDefault();
    };

    // Capture runs before Termix's own handler, which then sees the click
    // was claimed and leaves tab back and forward alone.
    window.addEventListener("mouseup", handleMouseNavigation, true);
    window.addEventListener("auxclick", preventBrowserMouseNavigation, true);
    return () => {
      window.removeEventListener("mouseup", handleMouseNavigation, true);
      window.removeEventListener(
        "auxclick",
        preventBrowserMouseNavigation,
        true,
      );
    };
  }, [goBack, goForward, paneRootRef, paneVisibleRef]);

  const goUp = useCallback(() => {
    if (currentPath === "/") return;
    const parent =
      currentPath.substring(0, currentPath.lastIndexOf("/")) || "/";
    navigateTo(parent);
  }, [currentPath, navigateTo]);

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
    const DEBOUNCE_MS = 500;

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

    if (now - lastRefreshTime < DEBOUNCE_MS) {
      // Trailing forced read so the post-mutation listing is never skipped.
      if (refreshTrailingTimerRef.current)
        clearTimeout(refreshTrailingTimerRef.current);
      refreshTrailingTimerRef.current = setTimeout(
        run,
        DEBOUNCE_MS - (now - lastRefreshTime),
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

  useEffect(() => {
    let cancelled = false;
    setDiskInfo(null);
    if (currentHost?.id) {
      // Undefined while the host-metrics plugin is off: no disk bar then.
      invokeAction("host-metrics.disk", currentHost.id) // plugin-id-ok: disk usage action from Host Metrics
        .then((result) => {
          if (cancelled) return;
          const disk = result as HostDiskInfo | null | undefined;
          if (disk?.percent != null && disk.usedHuman && disk.totalHuman) {
            setDiskInfo({
              usedHuman: disk.usedHuman,
              totalHuman: disk.totalHuman,
              percent: disk.percent,
              mount: disk.mount ?? null,
              filesystems: disk.filesystems ?? [],
            });
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [currentHost?.id, lastRefreshTime, setDiskInfo]);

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

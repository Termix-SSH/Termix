import { useCallback, useEffect, useRef } from "react";
import { peekCachedFileList } from "./lib/file-list-request-cache";
import type { useFilesState } from "./useFilesState";
import { useMouseBackForward } from "./useMouseBackForward";

/** Moving between folders, with a history. */
export function useFolderNavigation(
  stateActions: ReturnType<typeof useFilesState>,
  loadDirectory: (path: string, forceRefresh?: boolean) => Promise<boolean>,
) {
  const {
    sshSessionId,
    currentPath,
    currentPathRef,
    directoryPrefetchRef,
    directoryRequestRef,
    lastPathChangeRef,
    setCurrentPath,
    setFiles,
    setIsLoading,
    navHistory,
    navIndex,
    setNavHistory,
    setNavIndex,
    externalPath,
    onPathChange,
    paneRootRef,
    paneVisibleRef,
  } = stateActions;

  /** Puts another folder on screen; the path change then loads it. */
  const showFolder = useCallback(
    (path: string) => {
      directoryPrefetchRef.current?.setForeground(true);
      // Answers still on the way belong to the folder left behind.
      directoryRequestRef.current += 1;
      lastPathChangeRef.current = "";
      const cached = sshSessionId
        ? peekCachedFileList(sshSessionId, path)
        : null;
      if (cached) setFiles(cached.files);
      setIsLoading(!!sshSessionId && !cached);
      setCurrentPath(path);
    },
    [
      sshSessionId,
      directoryPrefetchRef,
      directoryRequestRef,
      lastPathChangeRef,
      setCurrentPath,
      setFiles,
      setIsLoading,
    ],
  );

  const navigateTo = useCallback(
    (path: string) => {
      // The same folder again reads it again; no path change would.
      if (path === currentPathRef.current) {
        void loadDirectory(path, true);
        return;
      }
      showFolder(path);
      setNavHistory((prev) => {
        const next = [...prev.slice(0, navIndex + 1), path];
        setNavIndex(next.length - 1);
        return next;
      });
    },
    [
      navIndex,
      currentPathRef,
      loadDirectory,
      showFolder,
      setNavHistory,
      setNavIndex,
    ],
  );

  const goTo = useCallback(
    (index: number) => {
      if (index < 0 || index >= navHistory.length) return;
      setNavIndex(index);
      showFolder(navHistory[index]);
    },
    [navHistory, setNavIndex, showFolder],
  );
  const goBack = useCallback(() => goTo(navIndex - 1), [goTo, navIndex]);
  const goForward = useCallback(() => goTo(navIndex + 1), [goTo, navIndex]);
  useMouseBackForward(goBack, goForward, paneRootRef, paneVisibleRef);

  const goUp = useCallback(() => {
    if (currentPath === "/") return;
    const parent =
      currentPath.substring(0, currentPath.lastIndexOf("/")) || "/";
    navigateTo(parent);
  }, [currentPath, navigateTo]);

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

  return { navigateTo, goBack, goForward, goUp };
}

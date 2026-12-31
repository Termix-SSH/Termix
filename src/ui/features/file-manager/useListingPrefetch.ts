import { useEffect } from "react";
import { runAdaptiveBackgroundTask } from "@/lib/adaptive-resource-budget";
import { listSSHFiles } from "./api/ssh-file-operations-api";
import { createDirectoryPrefetch } from "./lib/directory-prefetch";
import { peekCachedFileList } from "./lib/file-list-request-cache";
import type { useFilesState } from "./useFilesState";

/** Reads the folders likely to be opened next, while nothing else loads. */
export function useListingPrefetch(
  stateActions: ReturnType<typeof useFilesState>,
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
  } = stateActions;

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
}

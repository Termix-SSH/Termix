import { useEffect } from "react";
import { useFileSearch, type SearchScope } from "../hooks/useFileSearch";
import { getFileProperties } from "../api/properties-api";
import type { TaskEvent } from "../api/tasks-api";
import type { FileItem } from "../host-types";
import type { useFilesDirectory } from "../useFilesDirectory";
import type { useFilesOpenFiles } from "../useFilesOpenFiles";
import type { useFilesState } from "../useFilesState";

/** Searching subfolders and inside files, and opening what was found. */
export function useFilesScreenSearch(
  stateActions: ReturnType<typeof useFilesState>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  openFilesActions: ReturnType<typeof useFilesOpenFiles>,
) {
  const {
    sshSessionId,
    currentPath,
    searchScope,
    setSearchScope,
    searchQuery,
    setSearchQuery,
    isFtp,
  } = stateActions;
  const search = useFileSearch(sshSessionId, currentPath, searchScope);
  const clearSearch = search.clear;
  useEffect(() => {
    if (!searchQuery) clearSearch();
  }, [searchQuery, clearSearch]);

  const changeScope = (scope: SearchScope) => {
    setSearchScope(scope);
    if (scope === "folder") clearSearch();
    else if (searchQuery) search.start(searchQuery, scope);
  };

  const close = () => {
    setSearchQuery("");
    clearSearch();
  };

  const showFolder = (folder: string) => {
    close();
    directoryActions.navigateTo(folder);
  };

  const openResult = async (result: TaskEvent) => {
    const path = result.path ?? "";
    if (result.kind === "directory") return showFolder(path);
    const file: FileItem = {
      name: path.slice(path.lastIndexOf("/") + 1),
      path,
      type: result.kind === "link" ? "link" : "file",
    };
    // The size decides whether a big file is asked about first.
    if (file.type === "file" && !isFtp && sshSessionId) {
      file.size = await getFileProperties(sshSessionId, path).then(
        (found) => found.size,
        () => undefined,
      );
    }
    await openFilesActions.handleFileOpen(
      file,
      result.line ? { line: result.line } : undefined,
    );
  };

  return {
    run: search.run,
    start: search.start,
    stop: search.stop,
    changeScope,
    close,
    showFolder,
    openResult,
  };
}

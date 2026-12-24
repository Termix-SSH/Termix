import { useEffect } from "react";
import { toast } from "sonner";
import {
  addFolderShortcut,
  addPinnedFile,
  addRecentFile,
  getPinnedFiles,
  removePinnedFile,
  removeRecentFile,
} from "./api/file-manager-data-api";
import type { FileItem } from "./host-types";
import type { useFilesState } from "./useFilesState";

export function useFilesBookmarks(
  stateActions: ReturnType<typeof useFilesState>,
) {
  const {
    currentHost,
    setPinnedFiles,
    setSidebarRefreshTrigger,
    t,
    pinnedFiles,
  } = stateActions;

  async function loadPinnedFiles() {
    if (!currentHost?.id) return;

    try {
      const pinnedData = await getPinnedFiles(currentHost.id);
      const pinnedPaths = new Set(pinnedData.map((item) => item.path));
      setPinnedFiles(pinnedPaths);
    } catch (error) {
      console.error("Failed to load pinned files:", error);
    }
  }

  async function handlePinFile(file: FileItem) {
    if (!currentHost?.id) return;

    try {
      await addPinnedFile(currentHost.id, file.path, file.name);
      setPinnedFiles((prev) => new Set([...prev, file.path]));
      setSidebarRefreshTrigger((prev) => prev + 1);
      toast.success(
        t("fileManager.filePinnedSuccessfully", { name: file.name }),
      );
    } catch {
      toast.error(t("fileManager.pinFileFailed"));
    }
  }

  async function handleUnpinFile(file: FileItem) {
    if (!currentHost?.id) return;

    try {
      await removePinnedFile(currentHost.id, file.path);
      setPinnedFiles((prev) => {
        const newSet = new Set(prev);
        newSet.delete(file.path);
        return newSet;
      });
      setSidebarRefreshTrigger((prev) => prev + 1);
      toast.success(
        t("fileManager.fileUnpinnedSuccessfully", { name: file.name }),
      );
    } catch {
      toast.error(t("fileManager.unpinFileFailed"));
    }
  }

  async function handleAddShortcut(path: string) {
    if (!currentHost?.id) return;

    try {
      const folderName = path.split("/").pop() || path;
      await addFolderShortcut(currentHost.id, path, folderName);
      setSidebarRefreshTrigger((prev) => prev + 1);
      toast.success(
        t("fileManager.shortcutAddedSuccessfully", { name: folderName }),
      );
    } catch {
      toast.error(t("fileManager.addShortcutFailed"));
    }
  }

  function isPinnedFile(file: FileItem): boolean {
    return pinnedFiles.has(file.path);
  }

  async function recordRecentFile(file: FileItem) {
    if (!currentHost?.id || file.type === "directory") return;

    try {
      await addRecentFile(currentHost.id, file.path, file.name);
      setSidebarRefreshTrigger((prev) => prev + 1);
    } catch {
      // Only the recent and pinned lists, safe to skip
    }
  }

  async function handleFileNotFound(file: FileItem) {
    if (!currentHost) return;

    try {
      await removeRecentFile(currentHost.id, file.path);

      await removePinnedFile(currentHost.id, file.path);

      setSidebarRefreshTrigger((prev) => prev + 1);
    } catch {
      // Only the recent and pinned lists, safe to skip
    }
  }

  useEffect(() => {
    if (currentHost?.id) loadPinnedFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pins load again only for another host
  }, [currentHost?.id]);
  return {
    handleFileNotFound,
    recordRecentFile,
    handlePinFile,
    handleUnpinFile,
    handleAddShortcut,
    isPinnedFile,
  };
}

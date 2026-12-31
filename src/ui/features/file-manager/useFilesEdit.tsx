import { useEffect } from "react";
import { toast } from "sonner";
import {
  changeSSHPermissions,
  createSSHFile,
  createSSHFolder,
  renameSSHItem,
} from "./api/ssh-file-operations-api";
import { waitForDeletes } from "./file-manager-utils.ts";
import type { FileItem } from "./host-types";
import { invalidateCachedFileList } from "./lib/file-list-request-cache";
import {
  addOptimisticItem,
  childPath,
  removePaths,
  renameOptimisticItem,
} from "./optimistic-file-list";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";

export function useFilesEdit(
  stateActions: ReturnType<typeof useFilesState>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  sessionActions: ReturnType<typeof useFilesSession>,
) {
  const {
    blockedByLock,
    t,
    setCreateIntent,
    setEditingFile,
    setPermissionsDialogFile,
    sshSessionId,
    currentHost,
    createIntent,
    pendingDeleteRef,
    currentPath,
    filesForPath,
    commitFilesForPath,
    sshSessionIdRef,
    currentPathRef,
    files,
    setSelection,
  } = stateActions;
  const { handleRefreshDirectory } = directoryActions;
  const { ensureSSHConnection } = sessionActions;

  function handleCreateNewFolder() {
    if (blockedByLock()) return;
    const defaultName = generateUniqueName(
      t("fileManager.newFolderDefault"),
      "directory",
    );
    setCreateIntent({
      id: Date.now().toString(),
      type: "directory" as const,
      defaultName,
      currentName: defaultName,
    });
  }

  function handleCreateNewFile() {
    if (blockedByLock()) return;
    const defaultName = generateUniqueName(
      t("fileManager.newFileDefault"),
      "file",
    );
    setCreateIntent({
      id: Date.now().toString(),
      type: "file" as const,
      defaultName,
      currentName: defaultName,
    });
  }

  function handleRenameFile(file: FileItem) {
    if (blockedByLock()) return;
    setEditingFile(file);
  }

  function handleOpenPermissionsDialog(file: FileItem) {
    if (blockedByLock()) return;
    setPermissionsDialogFile(file);
  }

  async function handleSavePermissions(file: FileItem, permissions: string) {
    if (!sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }

    try {
      await changeSSHPermissions(
        sshSessionId,
        file.path,
        permissions,
        currentHost?.id,
        currentHost?.userId?.toString(),
      );

      toast.success(t("fileManager.permissionsChangedSuccessfully"));
      await handleRefreshDirectory();
    } catch (error: unknown) {
      toast.error(t("fileManager.failedToChangePermissions"));
      throw error;
    }
  }

  async function handleConfirmCreate(name: string) {
    if (!createIntent || !sshSessionId) return;
    await waitForDeletes(pendingDeleteRef);

    const operationPath = currentPath;
    const operationSession = sshSessionId;
    const optimisticPath = childPath(operationPath, name);
    const previousFiles = filesForPath(operationSession, operationPath);
    const optimisticFiles = addOptimisticItem(
      previousFiles,
      operationPath,
      name,
      createIntent.type,
    );
    const didAddOptimistically = optimisticFiles !== previousFiles;
    commitFilesForPath(operationSession, operationPath, optimisticFiles);
    const createdType = createIntent.type;
    setCreateIntent(null);

    try {
      await ensureSSHConnection();

      if (createdType === "file") {
        await createSSHFile(
          sshSessionId,
          currentPath,
          name,
          "",
          currentHost?.id,
          currentHost?.userId?.toString(),
        );
        toast.success(t("fileManager.fileCreatedSuccessfully", { name }));
      } else {
        await createSSHFolder(
          sshSessionId,
          currentPath,
          name,
          currentHost?.id,
          currentHost?.userId?.toString(),
        );
        toast.success(t("fileManager.folderCreatedSuccessfully", { name }));
      }

      if (
        sshSessionIdRef.current === operationSession &&
        currentPathRef.current === operationPath
      ) {
        handleRefreshDirectory();
      } else {
        invalidateCachedFileList(operationSession, operationPath);
      }
    } catch (error: unknown) {
      if (didAddOptimistically) {
        commitFilesForPath(
          operationSession,
          operationPath,
          removePaths(
            filesForPath(operationSession, operationPath),
            new Set([optimisticPath]),
          ),
        );
      }
      const axiosError = error as {
        response?: { status?: number; data?: { error?: string } };
      };
      if (
        axiosError.response?.status === 403 ||
        axiosError.response?.data?.error
          ?.toLowerCase()
          .includes("permission denied")
      ) {
        toast.error(t("fileManager.permissionDenied"));
      } else {
        toast.error(t("fileManager.failedToCreateItem"));
      }
    }
  }

  function handleCancelCreate() {
    setCreateIntent(null);
  }

  async function handleRenameConfirm(file: FileItem, newName: string) {
    if (!sshSessionId) return;
    await waitForDeletes(pendingDeleteRef);

    const operationPath = currentPath;
    const operationSession = sshSessionId;
    const renamedPath = childPath(
      file.path.slice(0, Math.max(1, file.path.lastIndexOf("/"))),
      newName,
    );
    const operationFiles = filesForPath(operationSession, operationPath);
    const didRenameOptimistically = !operationFiles.some(
      (entry) => entry.path === renamedPath && entry.path !== file.path,
    );
    if (didRenameOptimistically) {
      commitFilesForPath(
        operationSession,
        operationPath,
        renameOptimisticItem(operationFiles, file.path, newName),
      );
      // The renamed file stays selected, so the keyboard goes on from it.
      setSelection([{ ...file, name: newName, path: renamedPath }]);
    }
    setEditingFile(null);

    try {
      await ensureSSHConnection();

      await renameSSHItem(
        sshSessionId,
        file.path,
        newName,
        currentHost?.id,
        currentHost?.userId?.toString(),
      );

      toast.success(
        t("fileManager.itemRenamedSuccessfully", {
          type: t(`fileManager.type_${file.type}`),
        }),
      );
      if (
        sshSessionIdRef.current === operationSession &&
        currentPathRef.current === operationPath
      ) {
        handleRefreshDirectory();
      } else {
        invalidateCachedFileList(operationSession, operationPath);
      }
    } catch (error: unknown) {
      if (didRenameOptimistically) {
        commitFilesForPath(
          operationSession,
          operationPath,
          renameOptimisticItem(
            filesForPath(operationSession, operationPath),
            renamedPath,
            file.name,
          ),
        );
      }
      const axiosError = error as {
        response?: { status?: number; data?: { error?: string } };
      };
      if (
        axiosError.response?.status === 403 ||
        axiosError.response?.data?.error
          ?.toLowerCase()
          .includes("permission denied")
      ) {
        toast.error(t("fileManager.permissionDenied"));
      } else {
        toast.error(t("fileManager.failedToRenameItem"));
      }
    }
  }

  function handleStartEdit(file: FileItem) {
    if (blockedByLock()) return;
    setEditingFile(file);
  }

  function handleCancelEdit() {
    setEditingFile(null);
  }

  function generateUniqueName(
    baseName: string,
    type: "file" | "directory",
  ): string {
    const existingNames = files.map((f) => f.name.toLowerCase());
    let candidateName = baseName;
    let counter = 1;

    while (existingNames.includes(candidateName.toLowerCase())) {
      if (type === "file" && baseName.includes(".")) {
        const lastDotIndex = baseName.lastIndexOf(".");
        const nameWithoutExt = baseName.substring(0, lastDotIndex);
        const extension = baseName.substring(lastDotIndex);
        candidateName = `${nameWithoutExt}${counter}${extension}`;
      } else {
        candidateName = `${baseName}${counter}`;
      }
      counter++;
    }

    return candidateName;
  }

  useEffect(() => {
    setCreateIntent(null);
  }, [currentPath, setCreateIntent]);
  return {
    handleOpenPermissionsDialog,
    handleCreateNewFolder,
    handleCreateNewFile,
    handleRenameConfirm,
    handleStartEdit,
    handleCancelEdit,
    handleConfirmCreate,
    handleCancelCreate,
    handleRenameFile,
    handleSavePermissions,
  };
}

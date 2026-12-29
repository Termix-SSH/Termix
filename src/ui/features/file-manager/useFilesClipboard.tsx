import type { UndoAction } from "./file-manager-types";
import { copyToClipboard } from "@/lib/clipboard";
import React, { useEffect } from "react";
import { toast } from "sonner";
import {
  copySSHItem,
  transferItemsOnHost,
  deleteSSHItem,
  moveSSHItem,
} from "./api/ssh-file-operations-api";
import {
  addTransferRecent,
  transferToHost,
  type TransferMethodPreference,
} from "./api/transfer-api";
import { waitForDeletes } from "./file-manager-utils.ts";
import { type SidebarItem } from "./FileManagerSidebar.tsx";
import type { FileItem } from "./host-types";
import { getErrorMessage } from "@/lib/error-message";
import { waitForTransfer } from "./lib/file-jobs";
import { isPermissionDenied } from "./lib/permission-denied";
import type { useFilesConflicts } from "./useFilesConflicts";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";

export function useFilesClipboard(
  stateActions: ReturnType<typeof useFilesState>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  sessionActions: ReturnType<typeof useFilesSession>,
  conflictsActions: ReturnType<typeof useFilesConflicts>,
) {
  const {
    setClipboard,
    selectedFiles,
    setContextMenu,
    currentHost,
    sshSessionId,
    t,
    blockedByLock,
    clipboard,
    currentPath,
    clearSelection,
    setUndoHistory,
    pendingDeleteRef,
    setTransferFiles,
    setTransferMove,
    setTransferDialogOpen,
    transferFiles,
    transferMove,
    undoHistory,
    files,
    confirm,
  } = stateActions;
  const { handleRefreshDirectory } = directoryActions;
  const { ensureSSHConnection } = sessionActions;
  const { planConflicts } = conflictsActions;

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          files: FileItem[];
          operation: "copy" | "cut";
          sourceHostId: number | null;
          sourceSessionId: string | null;
        }>
      ).detail;
      if (!detail) return;
      setClipboard(detail);
    };
    window.addEventListener("file-manager:clipboard", handler);
    return () => window.removeEventListener("file-manager:clipboard", handler);
  }, [setClipboard]);

  function handleContextMenu(event: React.MouseEvent, file?: FileItem) {
    event.preventDefault();

    let files: FileItem[] = [];
    if (file) {
      const isFileSelected = selectedFiles.some((f) => f.path === file.path);
      files = isFileSelected ? selectedFiles : [file];
    } else if (selectedFiles.length > 0) {
      // Empty space gets its own menu, like a desktop file manager.
      clearSelection();
    }

    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      isVisible: true,
      files,
    });
  }

  function handleSidebarItemContextMenu(
    event: React.MouseEvent,
    item: SidebarItem,
  ) {
    const file: FileItem = {
      name: item.name,
      path: item.path,
      type:
        item.type === "recent" || item.type === "pinned" ? "file" : "directory",
    };
    handleContextMenu(event, file);
  }

  function handleCopyFiles(files: FileItem[]) {
    const entry = {
      files,
      operation: "copy" as const,
      sourceHostId: currentHost?.id ?? null,
      sourceSessionId: sshSessionId,
    };
    setClipboard(entry);
    window.dispatchEvent(
      new CustomEvent("file-manager:clipboard", { detail: entry }),
    );
    toast.success(
      t("fileManager.filesCopiedToClipboard", { count: files.length }),
    );
  }

  function handleCutFiles(files: FileItem[]) {
    if (blockedByLock()) return;
    const entry = {
      files,
      operation: "cut" as const,
      sourceHostId: currentHost?.id ?? null,
      sourceSessionId: sshSessionId,
    };
    setClipboard(entry);
    window.dispatchEvent(
      new CustomEvent("file-manager:clipboard", { detail: entry }),
    );
    toast.success(
      t("fileManager.filesCutToClipboard", { count: files.length }),
    );
  }

  function handleCopyPath(files: FileItem[]) {
    if (files.length === 0) return;

    const paths = files.map((file) => file.path).join("\n");

    copyToClipboard(paths).then((ok) => {
      if (ok) {
        toast.success(
          files.length === 1
            ? t("fileManager.pathCopiedToClipboard")
            : t("fileManager.pathsCopiedToClipboard", { count: files.length }),
        );
      } else {
        toast.error(t("fileManager.failedToCopyPath"));
      }
    });
  }

  function handleCopyFolderLink(path: string) {
    if (!currentHost?.id) return;
    const params = new URLSearchParams({
      view: "file-manager",
      hostId: String(currentHost.id),
      path,
    });
    const url = `${window.location.origin}?${params.toString()}`;
    copyToClipboard(url).then((ok) => {
      if (ok) {
        toast.success(t("fileManager.folderLinkCopied"));
      } else {
        toast.error(t("fileManager.failedToCopyFolderLink"));
      }
    });
  }

  async function handleCrossHostPaste(
    source = clipboard,
    destination = currentPath,
  ) {
    if (blockedByLock()) return;
    if (!source || !sshSessionId || !currentHost) return;

    const { files, operation, sourceSessionId } = source;
    if (!sourceSessionId) return;

    const sourcePaths = files.map((f) => f.path);
    const isSingleFile = files.length === 1 && files[0].type === "file";
    const base = destination.replace(/\/+$/, "") || "/";
    const destPath = isSingleFile
      ? base.endsWith("/")
        ? `${base}${files[0].name}`
        : `${base}/${files[0].name}`
      : base;

    try {
      const { transferId } = await transferToHost(
        sourceSessionId,
        sourcePaths,
        sshSessionId,
        destPath,
        operation === "cut",
        "auto",
        2,
      );

      const finalStatus = await waitForTransfer(transferId);

      if (
        finalStatus.status !== "success" &&
        finalStatus.status !== "partial"
      ) {
        return;
      }

      if (operation === "cut") {
        setClipboard(null);
      }

      handleRefreshDirectory();
      clearSelection();
    } catch (error: unknown) {
      const err = error as { message?: string };
      toast.error(
        `${t("transfer.transferError")}: ${err.message || t("fileManager.unknownError")}`,
      );
    }
  }

  type Planned = { item: FileItem; name: string; overwrite: boolean };
  type Completed = {
    originalPath: string;
    targetPath: string;
    targetName: string;
    isDirectory: boolean;
    overwrite: boolean;
  };

  const completedItem = (
    { item, overwrite }: Planned,
    targetPath: string,
    targetName: string,
  ): Completed => ({
    originalPath: item.path,
    targetPath,
    targetName,
    isDirectory: item.type === "directory",
    overwrite,
  });

  /** SSH copies or moves the whole batch in one request. */
  async function transferTogether(
    plan: Planned[],
    targetDir: string,
    operation: "copy" | "cut",
  ): Promise<Completed[]> {
    const base = targetDir.replace(/\/+$/, "");
    const results = await transferItemsOnHost(
      sshSessionId!,
      operation,
      targetDir,
      plan.map(({ item, name, overwrite }) => ({
        source: item.path,
        name,
        overwrite,
      })),
    );
    return plan.flatMap((planned, index) =>
      results[index]
        ? [completedItem(planned, `${base}/${planned.name}`, planned.name)]
        : [],
    );
  }

  /** Other protocols take one item a request, and go on past a failed one. */
  async function transferOneByOne(
    plan: Planned[],
    targetDir: string,
    operation: "copy" | "cut",
  ): Promise<Completed[]> {
    const base = targetDir.replace(/\/+$/, "");
    const completed: Completed[] = [];
    for (const planned of plan) {
      const { item, name, overwrite } = planned;
      try {
        if (operation === "copy") {
          const result = await copySSHItem(
            sshSessionId!,
            item.path,
            targetDir,
            currentHost?.id,
            currentHost?.userId?.toString(),
            { name, overwrite },
          );
          completed.push(
            completedItem(
              planned,
              result.targetPath || `${base}/${name}`,
              result.uniqueName || name,
            ),
          );
        } else {
          await moveSSHItem(
            sshSessionId!,
            item.path,
            `${base}/${name}`,
            currentHost?.id,
            currentHost?.userId?.toString(),
            overwrite,
          );
          completed.push(completedItem(planned, `${base}/${name}`, name));
        }
      } catch (error) {
        toast.error(
          isPermissionDenied(error)
            ? t("fileManager.permissionDenied")
            : t("fileManager.operationFailed", {
                operation:
                  operation === "copy"
                    ? t("fileManager.copy")
                    : t("fileManager.move"),
                name: item.name,
                error: getErrorMessage(error, String(error)),
              }),
        );
      }
    }
    return completed;
  }

  async function transferItems(
    items: FileItem[],
    targetDir: string,
    operation: "copy" | "cut",
  ) {
    await ensureSSHConnection();
    const base = targetDir.replace(/\/+$/, "");
    const candidates = items.filter(
      (file) => operation === "copy" || file.path !== `${base}/${file.name}`,
    );
    const plan = await planConflicts(
      candidates,
      targetDir,
      (file) => operation === "copy" && file.path === `${base}/${file.name}`,
    );
    if (!plan) return [];
    if (!plan.length) return [];
    const completed = stateActions.isFtp
      ? await transferOneByOne(plan, targetDir, operation)
      : await transferTogether(plan, targetDir, operation);
    // Overwrites cannot be undone without a backup of the replaced file.
    if (completed.some((file) => file.overwrite)) setUndoHistory([]);
    const undoable = completed.filter((file) => !file.overwrite);
    if (undoable.length > 0) {
      const undoAction: UndoAction = {
        type: operation,
        description: t(
          operation === "copy"
            ? "fileManager.copiedItems"
            : "fileManager.movedItems",
          { count: undoable.length },
        ),
        data: { operation, copiedFiles: undoable, targetDirectory: targetDir },
        timestamp: Date.now(),
      };
      setUndoHistory((prev) => [...prev.slice(-9), undoAction]);
    }
    if (completed.length > 0) {
      toast.success(
        t("fileManager.operationCompleted", {
          operation:
            operation === "copy"
              ? t("fileManager.copy")
              : t("fileManager.move"),
          count: completed.length,
        }),
      );
      handleRefreshDirectory();
      clearSelection();
    }
    return completed;
  }

  async function handlePasteFiles() {
    if (blockedByLock()) return;
    if (!clipboard || !sshSessionId) return;
    await waitForDeletes(pendingDeleteRef);
    if (
      clipboard.sourceHostId !== null &&
      clipboard.sourceHostId !== currentHost?.id
    ) {
      await handleCrossHostPaste();
      return;
    }
    try {
      const { files, operation } = clipboard;
      const completed = await transferItems(files, currentPath, operation);
      if (operation === "cut" && completed.length > 0) {
        const moved = new Set(completed.map((file) => file.originalPath));
        const remaining = files.filter((file) => !moved.has(file.path));
        setClipboard(
          remaining.length ? { ...clipboard, files: remaining } : null,
        );
      }
    } catch (error) {
      toast.error(
        `${t("fileManager.pasteFailed")}: ${getErrorMessage(error, String(error))}`,
      );
    }
  }

  function handleOpenTransferDialog(files: FileItem[], move: boolean) {
    if (move && blockedByLock()) return;
    setTransferFiles(files);
    setTransferMove(move);
    setTransferDialogOpen(true);
  }

  async function handleTransferConfirm(
    destSessionId: string,
    destHostId: number,
    destPath: string,
    destPathLabel: string,
    methodPreference: TransferMethodPreference,
    parallelSegmentCount?: number,
  ) {
    if (!sshSessionId || !currentHost?.id || transferFiles.length === 0) return;

    const sourcePaths = transferFiles.map((f) => f.path);

    try {
      await ensureSSHConnection();

      const { transferId } = await transferToHost(
        sshSessionId,
        sourcePaths,
        destSessionId,
        destPath,
        transferMove,
        methodPreference,
        parallelSegmentCount,
      );

      const finalStatus = await waitForTransfer(transferId);

      if (
        finalStatus.status !== "success" &&
        finalStatus.status !== "partial"
      ) {
        return;
      }

      void addTransferRecent(
        currentHost.id,
        destHostId,
        destPathLabel,
        destPathLabel,
      );

      window.dispatchEvent(
        new CustomEvent("file-manager:refresh", {
          detail: { hostId: destHostId, path: destPathLabel },
        }),
      );

      if (transferMove) {
        handleRefreshDirectory();
        clearSelection();
      }
    } catch (error: unknown) {
      const err = error as { message?: string };
      toast.error(
        `${t("transfer.transferError")}: ${err.message || t("fileManager.unknownError")}`,
      );
    }
  }

  async function handleUndo() {
    if (blockedByLock()) return;
    await waitForDeletes(pendingDeleteRef);
    if (undoHistory.length === 0) {
      toast.info(t("fileManager.noUndoableActions"));
      return;
    }

    const lastAction = undoHistory[undoHistory.length - 1];

    try {
      await ensureSSHConnection();

      switch (lastAction.type) {
        case "copy":
          if (lastAction.data.copiedFiles) {
            let successCount = 0;
            const noTrash: {
              path: string;
              name: string;
              isDirectory: boolean;
            }[] = [];
            const remove = async (
              copy: (typeof noTrash)[number],
              permanent: boolean,
            ) => {
              try {
                await deleteSSHItem(
                  sshSessionId!,
                  copy.path,
                  copy.isDirectory,
                  currentHost?.id,
                  currentHost?.userId?.toString(),
                  permanent,
                );
                successCount++;
              } catch (error: unknown) {
                const refused = error as {
                  response?: { data?: { trashUnavailable?: boolean } };
                };
                if (!permanent && refused.response?.data?.trashUnavailable) {
                  noTrash.push(copy);
                  return;
                }
                toast.error(
                  t("fileManager.deleteCopiedFileFailed", {
                    name: copy.name,
                    error: getErrorMessage(error, String(error)),
                  }),
                );
              }
            };
            for (const copiedFile of lastAction.data.copiedFiles) {
              await remove(
                {
                  path: copiedFile.targetPath,
                  name: copiedFile.targetName,
                  isDirectory:
                    copiedFile.isDirectory ??
                    files.find((f) => f.path === copiedFile.targetPath)
                      ?.type === "directory",
                },
                false,
              );
            }
            let forGood: typeof noTrash = [];
            if (noTrash.length > 0) {
              const agreed = await confirm({
                title: t("fileManager.trashUnavailableConfirm"),
              });
              if (agreed) forGood = noTrash;
              else if (successCount === 0) return;
            }
            for (const copy of forGood) await remove(copy, true);

            if (successCount > 0) {
              setUndoHistory((prev) => prev.slice(0, -1));
              toast.success(
                t("fileManager.undoCopySuccess", { count: successCount }),
              );
            } else {
              toast.error(t("fileManager.undoCopyFailedDelete"));
              return;
            }
          } else {
            toast.error(t("fileManager.undoCopyFailedNoInfo"));
            return;
          }
          break;

        case "cut":
          if (lastAction.data.copiedFiles) {
            let successCount = 0;
            for (const movedFile of lastAction.data.copiedFiles) {
              try {
                await moveSSHItem(
                  sshSessionId!,
                  movedFile.targetPath,
                  movedFile.originalPath,
                  currentHost?.id,
                  currentHost?.userId?.toString(),
                );
                successCount++;
              } catch (error: unknown) {
                toast.error(
                  t("fileManager.moveBackFileFailed", {
                    name: movedFile.targetName,
                    error: getErrorMessage(error, String(error)),
                  }),
                );
              }
            }

            if (successCount > 0) {
              setUndoHistory((prev) => prev.slice(0, -1));
              toast.success(
                t("fileManager.undoMoveSuccess", { count: successCount }),
              );
            } else {
              toast.error(t("fileManager.undoMoveFailedMove"));
              return;
            }
          } else {
            toast.error(t("fileManager.undoMoveFailedNoInfo"));
            return;
          }
          break;

        case "delete":
          toast.info(t("fileManager.undoDeleteNotSupported"));
          setUndoHistory((prev) => prev.slice(0, -1));
          return;

        default:
          toast.error(t("fileManager.undoTypeNotSupported"));
          return;
      }

      handleRefreshDirectory();
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error, String(error));
      toast.error(`${t("fileManager.undoOperationFailed")}: ${errorMessage}`);
    }
  }

  async function handleFileDrop(
    draggedFiles: FileItem[],
    targetFolder: FileItem,
  ) {
    if (blockedByLock()) return;
    if (!sshSessionId || targetFolder.type !== "directory") return;
    await waitForDeletes(pendingDeleteRef);
    try {
      await transferItems(draggedFiles, targetFolder.path, "cut");
    } catch (error) {
      toast.error(
        `${t("fileManager.moveOperationFailed")}: ${getErrorMessage(error, String(error))}`,
      );
    }
  }
  return {
    handlePaneDrop: async (
      sourceSessionId: string,
      items: FileItem[],
      folder?: FileItem,
    ) => {
      if (blockedByLock() || !sshSessionId) return;
      const destination = folder?.path ?? currentPath;
      if (sourceSessionId === sshSessionId) {
        await handleFileDrop(items, {
          path: destination,
          type: "directory",
          name: destination,
        });
      } else {
        await handleCrossHostPaste(
          {
            files: items,
            operation: "copy",
            sourceHostId: null,
            sourceSessionId,
          },
          destination,
        );
      }
    },
    handleCopyFiles,
    handleSidebarItemContextMenu,
    handleContextMenu,
    handleCutFiles,
    handlePasteFiles,
    handleUndo,
    handleFileDrop,
    handleCopyPath,
    handleCopyFolderLink,
    handleOpenTransferDialog,
    handleTransferConfirm,
  };
}

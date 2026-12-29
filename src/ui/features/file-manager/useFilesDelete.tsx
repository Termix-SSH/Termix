import { jobsStore } from "@/jobs";

import { useRef } from "react";
import { toast } from "sonner";
import {
  cancelDeleteItems,
  setSudoPassword,
  trashSSHItems,
} from "./api/ssh-file-operations-api";
import { carefulNames } from "@/lib/careful-hosts";
import { trashInBatches } from "./file-manager-utils.ts";
import type { FileItem } from "./host-types";
import { deletePrompt } from "./lib/delete-prompt";
import { removePaths } from "./optimistic-file-list";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";
import type { useFilesTransfers } from "./useFilesTransfers";
const TRASH_BATCH_SIZE = 200;
const TRASH_BATCHES_IN_FLIGHT = 3;
export function useFilesDelete(
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  transfersActions: ReturnType<typeof useFilesTransfers>,
) {
  const {
    currentPath,
    sshSessionId,
    updateDeletingPaths,
    deletingPathsRef,
    clearSelection,
    t,
    commitFilesForPath,
    filesForPath,
    setPendingSudoOperation,
    pendingDeleteRef,
    currentHost,
    setSudoDialogOpen,
    confirm,
    blockedByLock,
    confirmBeforeTrash,
    pendingSudoOperation,
    setCurrentPath,
  } = stateActions;
  const { ensureSSHConnection } = sessionActions;
  const { handleRefreshDirectory, loadDirectory } = directoryActions;
  const { handleDownloadFile } = transfersActions;

  type BulkDeleteOutcome = {
    targets: FileItem[];
    done: Set<FileItem>;
    failed: Set<FileItem>;
    needsSudo: Set<FileItem>;
    /** The session the batch ran in, for a retry. */
    session: string;
    itemError?: string;
    thrown?: unknown;
    cancelled: boolean;
  };

  /**
   * Deletes in batches while the rows stay on screen, dimmed, until the server
   * confirms each batch. Cancel also tells the server to stop starting items.
   */
  async function bulkDelete(
    operationSession: string,
    items: FileItem[],
    permanent: boolean,
  ): Promise<BulkDeleteOutcome> {
    const operationPath = currentPath;
    // A selected folder already takes its selected children with it.
    const targets = items.filter(
      (file) =>
        !items.some(
          (other) =>
            other.type === "directory" &&
            file.path.startsWith(other.path.replace(/\/+$/, "") + "/"),
        ),
    );
    const targetPaths = new Set(targets.map((file) => file.path));
    updateDeletingPaths(new Set([...deletingPathsRef.current, ...targetPaths]));
    clearSelection();
    const controller = new AbortController();
    // getRandomValues also works on HTTP LAN origins, unlike randomUUID.
    const opId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const remoteProtocol = stateActions.isFtp;
    const job = remoteProtocol
      ? jobsStore().startLocal({
          kind: "file-delete",
          title: {
            key: "jobs.title.deleting",
            params: { count: targets.length },
          },
          hostIds: currentHost?.id ? [currentHost.id] : [],
          stop: () => {
            controller.abort();
            void cancelDeleteItems(operationSession, opId);
          },
        })
      : null;
    let stopped = false;
    try {
      await ensureSSHConnection();
      const result = await trashInBatches(
        targets,
        remoteProtocol ? TRASH_BATCH_SIZE : 100_000,
        remoteProtocol ? TRASH_BATCHES_IN_FLIGHT : 1,
        async (batch) => {
          const results = await trashSSHItems(
            operationSession,
            batch.map((file) => file.path),
            {
              permanent,
              background: !remoteProtocol,
              opId,
              directories: batch
                .filter((file) => file.type === "directory")
                .map((file) => file.path),
            },
          );
          if (results.some((item) => item.error === "Cancelled"))
            stopped = true;
          return results;
        },
        {
          signal: controller.signal,
          onBatchDone: (confirmed) =>
            commitFilesForPath(
              operationSession,
              operationPath,
              removePaths(
                filesForPath(operationSession, operationPath),
                new Set(confirmed.map((file) => file.path)),
              ),
            ),
          onProgress: (done) =>
            job?.update({
              progress: { done, total: targets.length, unit: "items" },
            }),
        },
      );
      stopped ||= controller.signal.aborted;
      if (stopped) job?.stopped();
      else if (result.thrown || result.failed.size)
        job?.fail({ key: "jobs.detail.deleteFailed" });
      else job?.done();
      return {
        targets,
        ...result,
        session: operationSession,
        cancelled: stopped,
      };
    } catch (error) {
      job?.fail({ key: "jobs.detail.deleteFailed" });
      return {
        targets,
        session: operationSession,
        done: new Set(),
        failed: new Set(),
        needsSudo: new Set(),
        thrown: error,
        cancelled: false,
      };
    } finally {
      updateDeletingPaths(
        new Set(
          [...deletingPathsRef.current].filter((p) => !targetPaths.has(p)),
        ),
      );
    }
  }

  /**
   * Uploads, pastes and moves wait for this, so a file re-uploaded under a name
   * still being deleted can't be deleted too. Held through any fallback prompt.
   */
  // Resolved when the sudo dialog is submitted or dismissed, so the delete
  // barrier stays held while the user decides.
  const sudoWaitRef = useRef<(() => void) | null>(null);
  function dismissSudo() {
    setPendingSudoOperation(null);
    sudoWaitRef.current?.();
    sudoWaitRef.current = null;
  }

  function holdDeletes(): () => void {
    let release!: () => void;
    pendingDeleteRef.current = Promise.all([
      pendingDeleteRef.current,
      new Promise<void>((resolve) => (release = resolve)),
    ]);
    return release;
  }

  /** Reports a bulk delete and asks only about items the server actually failed. */
  async function afterBulkDelete(
    outcome: BulkDeleteOutcome,
    permanent: boolean,
  ): Promise<void> {
    const refresh = () => handleRefreshDirectory();
    if (outcome.done.size > 0 && !outcome.cancelled) {
      toast.success(
        t(
          permanent
            ? "fileManager.itemsDeletedSuccessfully"
            : "fileManager.itemsMovedToTrash",
          { count: outcome.done.size },
        ),
      );
    }
    if (outcome.cancelled) {
      toast.info(t("fileManager.localTransferCancelled"));
      refresh();
      return;
    }
    const thrown = outcome.thrown as
      | {
          response?: {
            data?: { trashUnavailable?: boolean; error?: string };
            status?: number;
          };
          message?: string;
        }
      | undefined;
    const trashUnavailable = thrown?.response?.data?.trashUnavailable === true;
    if (thrown && !trashUnavailable) {
      refresh();
      if (
        thrown.response?.status === 403 ||
        thrown.response?.data?.error
          ?.toLowerCase()
          .includes("permission denied")
      ) {
        toast.error(t("fileManager.permissionDenied"));
      } else if (
        thrown.message?.includes("connection") ||
        thrown.message?.includes("established")
      ) {
        toast.error(
          t("fileManager.sshConnectionFailed", {
            name: currentHost?.name,
            ip: currentHost?.ip,
            port: currentHost?.port,
          }),
        );
      } else {
        toast.error(t("fileManager.failedToDeleteItems"));
      }
      return;
    }
    // Only items the server tried and failed: batches never started stay put.
    const failed = [...outcome.failed];
    if (failed.length === 0) {
      refresh();
      return;
    }
    if (permanent) {
      if (outcome.needsSudo.size > 0) {
        setPendingSudoOperation({
          type: "delete",
          files: [...outcome.needsSudo],
        });
        const answered = new Promise<void>((resolve) => {
          sudoWaitRef.current = resolve;
        });
        setSudoDialogOpen(true);
        refresh();
        await answered;
        return;
      }
      toast.error(t("fileManager.failedToDeleteItems"));
      refresh();
      return;
    }
    if (await confirm({ title: t("fileManager.trashUnavailableConfirm") })) {
      await afterBulkDelete(
        await bulkDelete(outcome.session, failed, true),
        true,
      );
      return;
    }
    refresh();
    toast.error(t("fileManager.failedToDeleteItems"));
  }

  async function handleDeleteFiles(
    files: FileItem[],
    options: { permanent?: boolean } = {},
  ) {
    if (blockedByLock()) return;
    // Rows already being trashed can't be deleted again.
    files = files.filter((file) => !deletingPathsRef.current.has(file.path));
    if (!sshSessionId || files.length === 0) return;

    let confirmMessage: string;
    if (files.length === 1) {
      const file = files[0];
      if (file.type === "directory") {
        confirmMessage = t("fileManager.confirmDeleteFolder", {
          name: file.name,
        });
      } else {
        confirmMessage = t("fileManager.confirmDeleteSingleItem", {
          name: file.name,
        });
      }
    } else {
      const hasDirectory = files.some((file) => file.type === "directory");
      const translationKey = hasDirectory
        ? "fileManager.confirmDeleteMultipleItemsWithFolders"
        : "fileManager.confirmDeleteMultipleItems";

      confirmMessage = t(translationKey, {
        count: files.length,
      });
    }

    const run = async (permanent: boolean) => {
      const release = holdDeletes();
      try {
        await afterBulkDelete(
          await bulkDelete(sshSessionId, files, permanent),
          permanent,
        );
      } finally {
        release();
      }
    };

    // Shift+Delete skips the trash, so it always asks first, with Delete
    // permanently already ticked.
    // A folder on a marked host asks too, even with that question turned off.
    const askFolder =
      carefulNames([currentHost?.id]).length > 0 &&
      files.some((file) => file.type === "directory");
    if (!options.permanent && !confirmBeforeTrash && !askFolder) {
      await run(false);
      return;
    }
    let permanent = options.permanent === true;
    const ok = await confirm(
      deletePrompt(t, confirmMessage, permanent, (checked) => {
        permanent = checked;
      }) as Parameters<typeof confirm>[0],
    );
    if (ok) await run(permanent);
  }

  async function handleSudoPasswordSubmit(password: string) {
    if (!sshSessionId || !pendingSudoOperation) return;

    try {
      await setSudoPassword(sshSessionId, password);
      setSudoDialogOpen(false);

      if (pendingSudoOperation.type === "delete") {
        const sudoFiles = pendingSudoOperation.files;
        // Take the new barrier before the old one is released.
        const release = holdDeletes();
        dismissSudo();
        try {
          await afterBulkDelete(
            await bulkDelete(sshSessionId, sudoFiles, true),
            true,
          );
        } finally {
          release();
        }
        return;
      } else if (pendingSudoOperation.type === "download") {
        const file = pendingSudoOperation.file;
        dismissSudo();
        void handleDownloadFile(file);
        return;
      } else if (pendingSudoOperation.type === "navigate") {
        const success = await loadDirectory(pendingSudoOperation.path, true);
        if (success) {
          setCurrentPath(pendingSudoOperation.path);
          dismissSudo();
        }
        return;
      }

      dismissSudo();
    } catch (error: unknown) {
      const axiosError = error as {
        response?: { data?: { needsSudo?: boolean; sudoFailed?: boolean } };
        message?: string;
      };

      if (axiosError.response?.data?.sudoFailed) {
        toast.error(t("fileManager.sudoAuthFailed"));
        setSudoDialogOpen(true);
        return;
      }

      toast.error(axiosError.message || t("fileManager.sudoOperationFailed"));
      dismissSudo();
    }
  }
  return { handleDeleteFiles, dismissSudo, handleSudoPasswordSubmit };
}

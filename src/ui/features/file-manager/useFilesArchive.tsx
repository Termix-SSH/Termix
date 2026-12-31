import { toast } from "sonner";
import {
  compressSSHFiles,
  getSSHArchiveExtractionStatus,
  startSSHArchiveExtraction,
  type ArchiveExtractionStatus,
} from "./api/ssh-file-operations-api";
import type { FileItem } from "./host-types";
import { getErrorMessage } from "@/lib/error-message";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";
const EXTRACT_POLL_MS = 1000;
const EXTRACT_MAX_FAILED_POLLS = 5;

export function useFilesArchive(
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
) {
  const {
    blockedByLock,
    sshSessionId,
    t,
    mountedRef,
    setCompressDialogFiles,
    compressDialogFiles,
    currentHost,
    clearSelection,
  } = stateActions;
  const { ensureSSHConnection } = sessionActions;
  const { handleRefreshDirectory } = directoryActions;

  async function handleExtractArchive(file: FileItem) {
    if (blockedByLock()) return;
    if (!sshSessionId) return;
    const sessionId = sshSessionId;
    try {
      await ensureSSHConnection();
      const { operationId } = await startSSHArchiveExtraction(
        sessionId,
        file.path,
      );

      let failedPolls = 0;
      for (;;) {
        let status: ArchiveExtractionStatus;
        try {
          status = await getSSHArchiveExtractionStatus(sessionId, operationId);
          failedPolls = 0;
        } catch (error) {
          // The extraction runs on the host either way; one dropped poll
          // is not a failed extraction.
          if (++failedPolls >= EXTRACT_MAX_FAILED_POLLS) throw error;
          await new Promise((r) => setTimeout(r, EXTRACT_POLL_MS));
          continue;
        }
        if (status.status === "error") {
          throw new Error(status.error || t("fileManager.extractFailed"));
        }

        if (status.status === "done") break;
        await new Promise((r) => setTimeout(r, EXTRACT_POLL_MS));
        if (!mountedRef.current) return;
      }

      toast.success(
        t("fileManager.archiveExtractedSuccessfully", { name: file.name }),
      );
      handleRefreshDirectory();
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error, String(error));

      toast.error(`${t("fileManager.extractFailed")}: ${errorMessage}`);
      // A failed run can still leave files behind.
      handleRefreshDirectory();
    }
  }

  function handleOpenCompressDialog(files: FileItem[]) {
    if (blockedByLock()) return;
    setCompressDialogFiles(files);
  }

  async function handleCompress(archiveName: string, format: string) {
    if (!sshSessionId || compressDialogFiles.length === 0) return;

    try {
      await ensureSSHConnection();

      const paths = compressDialogFiles.map((f) => f.path);
      const fileNames = compressDialogFiles.map((f) => f.name);

      toast.info(
        t("fileManager.compressingFiles", {
          count: fileNames.length,
          name: archiveName,
        }),
      );

      await compressSSHFiles(
        sshSessionId,
        paths,
        archiveName,
        format,
        currentHost?.id,
        currentHost?.userId?.toString(),
      );

      toast.success(
        t("fileManager.filesCompressedSuccessfully", {
          name: archiveName,
        }),
      );
      handleRefreshDirectory();
      clearSelection();
    } catch (error: unknown) {
      const errorMessage = getErrorMessage(error, String(error));
      // The archive is there, but lacks files that could not be read.
      const { response } = error as {
        response?: { data?: { partial?: boolean } };
      };
      if (response?.data?.partial) toast.warning(errorMessage);
      else toast.error(`${t("fileManager.compressFailed")}: ${errorMessage}`);
      // zip reports a failure even when it wrote most of the archive.
      handleRefreshDirectory();
    }
  }
  return { handleExtractArchive, handleOpenCompressDialog, handleCompress };
}

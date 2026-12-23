import { jobsStore } from "@/jobs";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/app-api";
import type { FileItem } from "../host-types";
import type { LocalWalkResult } from "../local-types";
import { useSettings } from "@/app-api";
import {
  cancelLocalTransfer,
  createLocalTransferId,
  downloadSessionFileToLocal,
  uploadLocalFileToSession,
} from "../api/local-transfer-api";
import { createSSHFolder, listSSHFiles } from "../api/ssh-file-operations-api";
import {
  ensureLocalDirectory,
  getLocalHome,
  localPathsExist,
  walkLocalPaths,
} from "../lib/local-files";
import {
  UnsafeLocalNameError,
  buildLocalDestination,
  clampTransferConcurrency,
  DEFAULT_TRANSFER_CONCURRENCY,
  runWithConcurrency,
  takeLegacyTransferConcurrency,
  joinRemotePath,
  planRemoteDirectories,
  remoteBaseName,
  remoteDirForRelativePath,
} from "../local-transfer-utils.ts";
import { startFileJob } from "../lib/file-jobs";
import { TransferSpeed } from "../lib/transfer-speed";

interface UseLocalTransfersOptions {
  sshSessionId: string | null;
  hostId?: number;
  ensureSSHConnection: () => Promise<unknown>;
  /** Called after uploads so the remote listing can refresh. */
  onRemoteChanged: (remoteDir: string) => void;
  /** Called after downloads so the local pane can refresh. */
  onLocalChanged: (localDir: string) => void;
}

interface RemoteDownloadPlanEntry {
  remotePath: string;
  /** "/"-separated, includes the dragged root's own name. */
  relativePath: string;
  size?: number;
}

/**
 * Asks whether existing local files may be replaced. Resolves `true` only on
 * an explicit "Replace"; dismissing, auto-close and "Skip" all mean skip, so
 * the batch can never overwrite silently.
 */
function askReplaceExisting(
  t: ReturnType<typeof useTranslation>["t"],
  count: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    toast.warning(t("fileManager.localReplaceExistingPrompt", { count }), {
      duration: 15000,
      action: {
        label: t("fileManager.localReplace"),
        onClick: () => settle(true),
      },
      cancel: {
        label: t("fileManager.localSkipExisting"),
        onClick: () => settle(false),
      },
      onDismiss: () => settle(false),
      onAutoClose: () => settle(false),
    });
  });
}

/** One line a user can act on, taken from whatever the bridge or backend said. */
function describeTransferError(error: unknown): string | undefined {
  const message =
    error instanceof Error ? error.message : String(error ?? "").trim();
  return message ? message.slice(0, 200) : undefined;
}

class TransferCancelledError extends Error {
  constructor() {
    super("Transfer cancelled");
    this.name = "TransferCancelledError";
  }
}

/**
 * Orchestrates batched local<->remote transfers for the dual-pane file
 * manager: expands folders, creates directory skeletons, streams files one by
 * one through the Electron main process, and reports aggregate progress in a
 * single toast with a cancel button.
 */
export function useLocalTransfers({
  sshSessionId,
  hostId,
  ensureSSHConnection,
  onRemoteChanged,
  onLocalChanged,
}: UseLocalTransfersOptions) {
  const { t } = useTranslation();

  // "Simultaneous file transfers", the transferConcurrency user setting.
  const userSettings = useSettings("user");
  const concurrencyRef = useRef(DEFAULT_TRANSFER_CONCURRENCY);
  concurrencyRef.current = clampTransferConcurrency(
    userSettings.values.transferConcurrency ?? DEFAULT_TRANSFER_CONCURRENCY,
  );
  const { loaded: settingsLoaded, save: saveUserSettings } = userSettings;
  useEffect(() => {
    if (!settingsLoaded) return;
    // A value this browser kept before 2.9.0 fills a setting still at its default.
    const legacy = takeLegacyTransferConcurrency();
    if (
      legacy !== null &&
      legacy !== concurrencyRef.current &&
      concurrencyRef.current === DEFAULT_TRANSFER_CONCURRENCY
    ) {
      concurrencyRef.current = legacy;
      void saveUserSettings({ transferConcurrency: legacy }).catch(() => {});
    }
  }, [settingsLoaded, saveUserSettings]);

  const runBatch = useCallback(
    async (
      direction: "upload" | "download",
      totalFiles: number,
      totalBytes: number,
      sessionId: string,
      work: (ctx: {
        /** Names every request of this job for the speed limit. */
        transfer: string;
        isCancelled: () => boolean;
        /** Marks a transfer as in flight so Cancel can reach it. */
        trackTransfer: (id: string, fileName: string) => void;
        /** Progress of one in-flight transfer; bytes are summed across all. */
        progress: (id: string, transferred: number) => void;
        /** Transfer finished (success or failure); its size is now settled. */
        settleTransfer: (id: string, size: number) => void;
      }) => Promise<{ failed: string[]; reason?: string }>,
    ) => {
      let cancelled = false;
      const inFlight = new Map<
        string,
        { fileName: string; transferred: number }
      >();
      let settledBytes = 0;
      const speed = new TransferSpeed(sessionId);
      const job = startFileJob({
        speed,
        kind: direction,
        name: "",
        count: totalFiles,
        hostId,
        stop: () => {
          cancelled = true;
          for (const id of inFlight.keys()) void cancelLocalTransfer(id);
        },
      });

      try {
        const refresh = () => {
          let bytesDone = settledBytes;
          for (const entry of inFlight.values()) bytesDone += entry.transferred;
          job.update({
            progress: { done: bytesDone, total: totalBytes, unit: "bytes" },
          });
        };
        const { failed, reason } = await work({
          transfer: speed.id,
          isCancelled: () => cancelled,
          trackTransfer: (id, fileName) => {
            inFlight.set(id, { fileName, transferred: 0 });
            refresh();
          },
          progress: (id, transferred) => {
            const entry = inFlight.get(id);
            if (!entry) return;
            entry.transferred = transferred;
            refresh();
          },
          settleTransfer: (id, size) => {
            inFlight.delete(id);
            settledBytes += size;
            refresh();
          },
        });

        if (cancelled) {
          job.stopped();
          return;
        }
        const key = direction === "upload" ? "Upload" : "Download";
        if (failed.length === 0) {
          job.done();
          return;
        }
        job.fail({
          key: "jobs.detail.filesFailed",
          params: { failed: failed.length, total: totalFiles },
        });
        if (failed.length === totalFiles && reason) {
          // Every file failed the same way more often than not (auth,
          // permissions, a dead session); say why.
          toast.error(t(`fileManager.local${key}Failed`), {
            description: reason,
          });
        }
      } catch (error) {
        if (error instanceof TransferCancelledError || cancelled) {
          job.stopped();
          return;
        }
        job.fail({
          key:
            direction === "upload"
              ? "jobs.detail.uploadFailed"
              : "jobs.detail.downloadFailed",
        });
        const message =
          error instanceof Error ? error.message : String(error ?? "");
        if (message) {
          toast.error(
            direction === "upload"
              ? t("fileManager.localUploadFailed")
              : t("fileManager.localDownloadFailed"),
            { description: message },
          );
        }
      }
    },
    [t, hostId],
  );

  /** Uploads local files/folders (by absolute path) into a remote directory. */
  const uploadLocalPaths = useCallback(
    async (
      localPaths: string[],
      remoteDir: string,
      /** Resolves name conflicts; null cancels. Omitted = legacy overwrite. */
      resolveConflicts?: (batch: LocalWalkResult) => Promise<{
        files: (LocalWalkResult["files"][number] & { overwrite: boolean })[];
        emptyDirs: string[];
      } | null>,
    ) => {
      if (!sshSessionId) {
        toast.error(t("fileManager.noSSHConnection"));
        return;
      }
      if (localPaths.length === 0) return;

      let plan: LocalWalkResult;
      try {
        plan = await walkLocalPaths(localPaths);
      } catch (error) {
        toast.error(
          t("fileManager.localUploadFailed"),
          error instanceof Error ? { description: error.message } : undefined,
        );
        return;
      }
      if (plan.files.length === 0 && plan.emptyDirs.length === 0) {
        toast.info(t("fileManager.localNothingToTransfer"));
        return;
      }

      // Rename/skip decisions are made before anything is written.
      const overwriteByPath = new Map<string, boolean>();
      if (resolveConflicts) {
        const resolved = await resolveConflicts(plan);
        if (!resolved) return;
        for (const f of resolved.files) {
          overwriteByPath.set(f.relativePath, f.overwrite);
        }
        plan = {
          ...plan,
          files: resolved.files,
          emptyDirs: resolved.emptyDirs,
          totalBytes: resolved.files.reduce((n, f) => n + f.size, 0),
        };
        if (plan.files.length === 0 && plan.emptyDirs.length === 0) return;
      }

      const sessionId = sshSessionId;
      await runBatch(
        "upload",
        plan.files.length,
        plan.totalBytes,
        sessionId,
        async ({
          transfer,
          isCancelled,
          trackTransfer,
          progress,
          settleTransfer,
        }) => {
          await ensureSSHConnection();

          const dirs = planRemoteDirectories(
            plan.files.map((f) => f.relativePath),
            plan.emptyDirs,
          );
          for (const dir of dirs) {
            if (isCancelled()) throw new TransferCancelledError();
            const parent = dir.includes("/")
              ? joinRemotePath(remoteDir, dir.slice(0, dir.lastIndexOf("/")))
              : remoteDir;
            const name = dir.split("/").pop()!;
            // The backend tolerates existing directories (#1442), so a
            // failure here is real and should stop the batch up front.
            await createSSHFolder(
              sessionId,
              parent,
              name,
              hostId,
              undefined,
              resolveConflicts ? remoteDir : undefined,
            );
          }

          // Files go up several at a time (see "Simultaneous File Transfers"
          // in the profile settings); directories were created above, so
          // order between files no longer matters.
          const failed: string[] = [];
          let reason: string | undefined;
          await runWithConcurrency(
            plan.files,
            concurrencyRef.current,
            async (file) => {
              const fileName = file.relativePath.split("/").pop()!;
              const targetDir = remoteDirForRelativePath(
                remoteDir,
                file.relativePath,
              );
              const transferId = createLocalTransferId("local-upload");
              trackTransfer(transferId, fileName);
              try {
                await uploadLocalFileToSession({
                  sessionId,
                  remoteDir: targetDir,
                  localPath: file.localPath,
                  fileName,
                  hostId,
                  transferId,
                  transfer,
                  ...(resolveConflicts
                    ? {
                        overwrite: overwriteByPath.get(file.relativePath),
                        uploadRoot: remoteDir,
                      }
                    : {}),
                  onProgress: ({ transferred }) =>
                    progress(transferId, transferred),
                });
              } catch (error) {
                if (!isCancelled()) {
                  failed.push(file.relativePath);
                  reason ??= describeTransferError(error);
                }
              } finally {
                settleTransfer(transferId, file.size);
              }
            },
            isCancelled,
          );
          return { failed, reason };
        },
      );

      onRemoteChanged(remoteDir);
    },
    [sshSessionId, hostId, ensureSSHConnection, onRemoteChanged, runBatch, t],
  );

  /** Downloads remote files/folders into a local directory. */
  const downloadRemoteItems = useCallback(
    async (items: FileItem[], localDir: string) => {
      if (!sshSessionId) {
        toast.error(t("fileManager.noSSHConnection"));
        return;
      }
      if (items.length === 0) return;
      const sessionId = sshSessionId;

      let separator: string;
      try {
        ({ separator } = await getLocalHome());
      } catch (error) {
        toast.error(
          t("fileManager.localDownloadFailed"),
          error instanceof Error ? { description: error.message } : undefined,
        );
        return;
      }
      // Every remote name is validated for the local platform and the result
      // must stay inside `localDir`; anything else is reported and skipped.
      const toLocalPath = (relativePath: string) =>
        buildLocalDestination(localDir, relativePath, separator);

      // Expand directories into a flat file plan first so the toast can show
      // a real total. Listing is the only part that goes through the
      // renderer's normal API path.
      const plan: RemoteDownloadPlanEntry[] = [];
      const emptyDirs: string[] = [];

      const preparation = new AbortController();
      const preparing = jobsStore().startLocal({
        kind: "file-download-plan",
        title: {
          key: "features.file-manager.fileManager.localPreparingDownload",
        },
        hostIds: hostId ? [hostId] : [],
        stop: () => preparation.abort(),
      });

      try {
        await ensureSSHConnection();

        const walkRemote = async (remotePath: string, relDir: string) => {
          preparation.signal.throwIfAborted();
          const { files } = await listSSHFiles(sessionId, remotePath, {
            force: true,
          });
          if (files.length === 0) {
            emptyDirs.push(relDir);
            return;
          }
          for (const child of files) {
            const rel = `${relDir}/${child.name}`;
            if (child.type === "directory") {
              await walkRemote(child.path, rel);
            } else if (child.type === "file" || child.type === "link") {
              plan.push({
                remotePath: child.path,
                relativePath: rel,
                size: child.size,
              });
            }
          }
        };

        for (const item of items) {
          const name = item.name || remoteBaseName(item.path);
          if (item.type === "directory") {
            await walkRemote(item.path, name);
          } else {
            plan.push({
              remotePath: item.path,
              relativePath: name,
              size: item.size,
            });
          }
        }
      } catch (error) {
        if (preparation.signal.aborted) {
          preparing.stopped();
          return;
        }
        preparing.fail({ key: "jobs.detail.downloadFailed" });
        toast.error(
          t("fileManager.localDownloadFailed"),
          error instanceof Error ? { description: error.message } : undefined,
        );
        return;
      }
      if (preparation.signal.aborted) {
        preparing.stopped();
        return;
      }
      preparing.done();

      if (plan.length === 0 && emptyDirs.length === 0) {
        toast.info(t("fileManager.localNothingToTransfer"));
        return;
      }

      // Drop anything whose remote name cannot become a safe local path
      // (separators, traversal, Windows-invalid characters). These never
      // reach the filesystem; the user is told how many were skipped.
      const unsafe: string[] = [];
      const safeDest = (relativePath: string): string | null => {
        try {
          return toLocalPath(relativePath);
        } catch (error) {
          if (error instanceof UnsafeLocalNameError) {
            unsafe.push(relativePath);
            return null;
          }
          throw error;
        }
      };
      const plannedDirs = emptyDirs
        .map((dir) => ({ dir, dest: safeDest(dir) }))
        .filter((d): d is { dir: string; dest: string } => d.dest !== null);
      const plannedFiles = plan
        .map((entry) => ({ entry, dest: safeDest(entry.relativePath) }))
        .filter(
          (p): p is { entry: RemoteDownloadPlanEntry; dest: string } =>
            p.dest !== null,
        );
      if (unsafe.length > 0) {
        toast.error(
          t("fileManager.localUnsafeNamesSkipped", { count: unsafe.length }),
          { description: unsafe.slice(0, 3).join(", ") },
        );
      }
      if (plannedFiles.length === 0 && plannedDirs.length === 0) {
        return;
      }

      // Collision policy: never replace silently. Find destinations that
      // already exist and let the user choose Replace or Skip for the batch.
      const destinations = plannedFiles.map((p) => p.dest);
      let existing: Set<string>;
      try {
        existing = new Set(await localPathsExist(destinations));
      } catch (error) {
        toast.error(
          t("fileManager.localDownloadFailed"),
          error instanceof Error ? { description: error.message } : undefined,
        );
        return;
      }
      let overwriteExisting = false;
      if (existing.size > 0) {
        overwriteExisting = await askReplaceExisting(t, existing.size);
      }
      const skipped = overwriteExisting
        ? []
        : plannedFiles.filter(({ dest }) => existing.has(dest));
      const work = overwriteExisting
        ? plannedFiles
        : plannedFiles.filter(({ dest }) => !existing.has(dest));
      if (skipped.length > 0) {
        toast.info(
          t("fileManager.localSkippedExisting", { count: skipped.length }),
        );
      }
      if (work.length === 0 && plannedDirs.length === 0) {
        onLocalChanged(localDir);
        return;
      }
      const workBytes = work.reduce((sum, w) => sum + (w.entry.size ?? 0), 0);

      await runBatch(
        "download",
        work.length,
        workBytes,
        sessionId,
        async ({
          transfer,
          isCancelled,
          trackTransfer,
          progress,
          settleTransfer,
        }) => {
          for (const { dest } of plannedDirs) {
            if (isCancelled()) throw new TransferCancelledError();
            await ensureLocalDirectory(dest, localDir);
          }

          const failed: string[] = [];
          let reason: string | undefined;
          await runWithConcurrency(
            work,
            concurrencyRef.current,
            async ({ entry, dest }) => {
              const fileName = entry.relativePath.split("/").pop()!;
              const transferId = createLocalTransferId("local-download");
              trackTransfer(transferId, fileName);
              try {
                await downloadSessionFileToLocal({
                  sessionId,
                  remotePath: entry.remotePath,
                  destPath: dest,
                  rootPath: localDir,
                  expectedSize: entry.size,
                  overwrite: overwriteExisting && existing.has(dest),
                  transferId,
                  transfer,
                  onProgress: ({ transferred }) =>
                    progress(transferId, transferred),
                });
              } catch (error) {
                if (!isCancelled()) {
                  failed.push(entry.relativePath);
                  reason ??= describeTransferError(error);
                }
              } finally {
                settleTransfer(transferId, entry.size ?? 0);
              }
            },
            isCancelled,
          );
          return { failed, reason };
        },
      );

      onLocalChanged(localDir);
    },
    [sshSessionId, ensureSSHConnection, onLocalChanged, runBatch, t],
  );

  return { uploadLocalPaths, downloadRemoteItems };
}

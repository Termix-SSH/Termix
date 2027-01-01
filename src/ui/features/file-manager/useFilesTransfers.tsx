import { useCallback, useRef } from "react";
import { toast } from "sonner";
import { createSSHFolder, uploadSSHFile } from "./api/ssh-file-operations-api";
import { runWithConcurrency } from "./local-transfer-utils";
import { waitForDeletes } from "./file-manager-utils.ts";
import { useDragAndDrop } from "./hooks/useDragAndDrop.ts";
import { useLocalTransfers } from "./hooks/useLocalTransfers.ts";
import type { FileItem } from "./host-types";
import { getErrorMessage } from "@/lib/error-message";
import { startFileJob } from "./lib/file-jobs";
import { TransferSpeed } from "./lib/transfer-speed";
import {
  RESUMABLE_MIN_BYTES,
  uploadResumable,
  wantsResume,
} from "./api/resumable-upload";
import { invalidateCachedFileList } from "./lib/file-list-request-cache";
import { asHttpError } from "./lib/http-error";
import { getLocalHome } from "./lib/local-files";
import type { useFilesConflicts } from "./useFilesConflicts";
import type { useFilesDesktopDrag } from "./useFilesDesktopDrag";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";

export function useFilesTransfers(
  conflictsActions: ReturnType<typeof useFilesConflicts>,
  stateActions: ReturnType<typeof useFilesState>,
  sessionActions: ReturnType<typeof useFilesSession>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  desktopDragActions: ReturnType<typeof useFilesDesktopDrag>,
) {
  const { planUpload } = conflictsActions;
  const {
    sshSessionId,
    currentHost,
    setSidebarRefreshTrigger,
    setLocalPaneRefreshToken,
    blockedByLock,
    currentPathRef,
    pendingDeleteRef,
    files,
    t,
    currentPath,
    setPendingSudoOperation,
    setSudoDialogOpen,
    localPaneAvailable,
    isFtp,
    localPaneOpen,
    localPanePath,
    confirm,
    link,
  } = stateActions;
  const { ensureSSHConnection } = sessionActions;
  const { handleRefreshDirectory } = directoryActions;
  const { localTransfersRef } = desktopDragActions;

  const { dragHandlers } = useDragAndDrop({
    onFilesDropped: handleFilesDropped,
    onItemsDropped: handleItemsDropped,
    onError: (error) => toast.error(error),
    maxFileSize: 5120,
  });

  // Dropped local paths are planned with the latest listing, not a stale render.
  const planUploadRef = useRef(planUpload);
  planUploadRef.current = planUpload;

  const localTransfers = useLocalTransfers({
    sshSessionId,
    hostId: currentHost?.id,
    ensureSSHConnection,
    onRemoteChanged: (remoteDir) => {
      if (sshSessionId) invalidateCachedFileList(sshSessionId, remoteDir);
      handleRefreshDirectory();
      setSidebarRefreshTrigger((prev) => prev + 1);
    },
    onLocalChanged: () => {
      setLocalPaneRefreshToken((prev) => prev + 1);
      link?.onLocalChanged?.();
    },
  });

  localTransfersRef.current = localTransfers;

  // Entries dragged from the local pane onto the remote grid (or onto one of
  // its folders) upload into that folder, preserving directory structure.
  const handleLocalFilesDrop = useCallback(
    (localPaths: string[], targetDir?: FileItem) => {
      if (blockedByLock()) return;
      const remoteDir = targetDir?.path ?? currentPathRef.current;
      void waitForDeletes(pendingDeleteRef).then(() =>
        localTransfers.uploadLocalPaths(localPaths, remoteDir, (batch) =>
          planUploadRef.current(batch.files, batch.emptyDirs, remoteDir),
        ),
      );
    },
    [localTransfers, blockedByLock, currentPathRef, pendingDeleteRef],
  );

  // Remote rows dragged onto the local pane download into the folder shown
  // there (or the folder row they were dropped on).
  const handleRemoteItemsDroppedToLocal = useCallback(
    (remotePaths: string[], localDir: string) => {
      const known = new Map(files.map((f) => [f.path, f]));
      const items: FileItem[] = remotePaths.map(
        (p) =>
          known.get(p) ?? {
            name: p.split("/").filter(Boolean).pop() || p,
            path: p,
            type: "file",
          },
      );
      void localTransfers.downloadRemoteItems(items, localDir);
    },
    [files, localTransfers],
  );

  async function handleItemsDropped(entries: FileSystemEntry[]) {
    if (blockedByLock()) return;
    if (!sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }
    const files: { file: File; relativePath: string }[] = [];
    const emptyDirs: string[] = [];

    async function readEntry(
      entry: FileSystemEntry,
      path: string,
    ): Promise<void> {
      if (entry.isFile) {
        const file = await new Promise<File>((resolve, reject) =>
          (entry as FileSystemFileEntry).file(resolve, reject),
        );
        files.push({ file, relativePath: path });
        return;
      }

      if (!entry.isDirectory) return;

      // readEntries only hands back a page at a time and signals the end with an
      // empty batch, so drain it fully before walking into the children.
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      const children: FileSystemEntry[] = [];
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
          reader.readEntries(resolve, reject),
        );
        if (batch.length === 0) break;
        children.push(...batch);
      }

      if (children.length === 0) {
        emptyDirs.push(path);
        return;
      }

      for (const child of children) {
        await readEntry(child, `${path}/${child.name}`);
      }
    }

    try {
      for (const entry of entries) {
        await readEntry(entry, entry.name);
      }
    } catch {
      toast.error(t("fileManager.failedToUploadFile"));
      return;
    }

    if (files.length === 0 && emptyDirs.length === 0) return;
    await waitForDeletes(pendingDeleteRef);

    await uploadBatch(files, emptyDirs);
  }

  async function uploadBatch(
    files: { file: File; relativePath: string }[],
    emptyDirs: string[],
    targetDir = currentPath,
  ) {
    if (!sshSessionId) return;
    const planned = await planUpload(files, emptyDirs, targetDir);
    if (!planned) return;
    const uploads = planned.files;
    files = uploads;
    emptyDirs = planned.emptyDirs;
    if (files.length === 0 && emptyDirs.length === 0) return;
    const controller = new AbortController();
    const totalBytes = files.reduce((n, f) => n + f.file.size, 0);
    const speed = new TransferSpeed(sshSessionId);
    const job = startFileJob({
      speed,
      kind: "upload",
      name: files[0]?.file.name ?? "",
      count: files.length,
      hostId: currentHost?.id,
      stop: () => controller.abort(),
    });
    const sent = new Map<string, number>();

    const render = () => {
      if (controller.signal.aborted) return;
      let loaded = 0;
      for (const v of sent.values()) loaded += v;
      job.update({
        progress: { done: loaded, total: totalBytes, unit: "bytes" },
      });
    };
    render();

    const failed: string[] = [];
    let full = false;
    let reconnecting: Promise<void> | null = null;
    const reconnect = () =>
      (reconnecting ??= ensureSSHConnection().finally(() => {
        reconnecting = null;
      }));
    let toldWhole = false;
    const tellWhole = () => {
      if (toldWhole) return;
      toldWhole = true;
      toast.info(t("fileManager.uploads.whole"));
    };

    try {
      await ensureSSHConnection();

      const base = targetDir.endsWith("/") ? targetDir : targetDir + "/";

      const dirs = new Set<string>();
      for (const relativePath of [
        ...files.map((f) => f.relativePath),
        ...emptyDirs.map((d) => `${d}/`),
      ]) {
        const parts = relativePath.split("/");
        for (let i = 1; i < parts.length; i++) {
          dirs.add(parts.slice(0, i).join("/"));
        }
      }

      // Shallowest first so each parent exists before its children.
      const sortedDirs = Array.from(dirs).sort(
        (a, b) =>
          a.split("/").length - b.split("/").length || a.localeCompare(b),
      );
      for (const dir of sortedDirs) {
        controller.signal.throwIfAborted();
        const parentDir = dir.split("/").slice(0, -1).join("/");
        const targetPath = parentDir ? `${base}${parentDir}/` : base;
        const folderName = dir.split("/").pop()!;
        await createSSHFolder(
          sshSessionId,
          targetPath,
          folderName,
          currentHost?.id,
          undefined,
          targetDir,
        );
      }

      const ticker = setInterval(render, 500);
      try {
        // Duplicate loose names may explicitly overwrite each other; keep their order.
        const concurrency =
          new Set(uploads.map((file) => file.relativePath)).size ===
          uploads.length
            ? 4
            : 1;
        await runWithConcurrency(
          uploads,
          concurrency,
          async ({ file, relativePath, overwrite }) => {
            controller.signal.throwIfAborted();
            const dirPart = relativePath.includes("/")
              ? relativePath.substring(0, relativePath.lastIndexOf("/"))
              : "";
            const uploadPath = dirPart ? `${base}${dirPart}/` : base;

            const name = relativePath.split("/").pop()!;
            try {
              const resumed =
                wantsResume(sshSessionId, file.size) &&
                (await uploadResumable({
                  sessionId: sshSessionId,
                  directory: uploadPath,
                  name,
                  file,
                  overwrite,
                  uploadRoot: targetDir,
                  speed,
                  signal: controller.signal,
                  onProgress: (bytes) => sent.set(relativePath, bytes),
                  reconnect,
                }));
              if (!resumed) {
                if (file.size >= RESUMABLE_MIN_BYTES) tellWhole();
                await uploadSSHFile(sshSessionId, uploadPath, name, file, {
                  hostId: currentHost?.id,
                  onProgress: (bytes) => sent.set(relativePath, bytes),
                  signal: controller.signal,
                  overwrite,
                  uploadRoot: targetDir,
                  transfer: speed.id,
                });
              }
              sent.set(relativePath, file.size);
            } catch (error) {
              controller.signal.throwIfAborted();
              const code = asHttpError(error).response?.data?.code;
              if (code === "no_space") full = true;
              else if (code === "taken")
                toast.error(t("fileManager.uploads.taken", { name }));
              else if (code === "exists")
                toast.error(t("fileManager.uploads.exists", { name }));
              failed.push(relativePath);
            }
          },
        );
      } finally {
        clearInterval(ticker);
      }

      controller.signal.throwIfAborted();
      if (failed.length === 0) {
        job.done();
      } else {
        job.fail(
          full
            ? { key: "jobs.detail.hostFull" }
            : {
                key: "jobs.detail.filesFailed",
                params: { failed: failed.length, total: files.length },
              },
        );
        if (full)
          toast.error(
            t("fileManager.uploads.hostFull", { name: currentHost?.name }),
          );
      }
      handleRefreshDirectory();
    } catch (error) {
      if (controller.signal.aborted) {
        job.stopped();
        handleRefreshDirectory();
        return;
      }
      job.fail({ key: "jobs.detail.uploadFailed" });
      const message = error instanceof Error ? error.message : "";
      toast.error(
        message.includes("connection") || message.includes("established")
          ? t("fileManager.sshConnectionFailed", {
              name: currentHost?.name,
              ip: currentHost?.ip,
              port: currentHost?.port,
            })
          : t("fileManager.failedToUploadFile"),
      );
    }
  }

  async function handleFilesDropped(fileList: FileList) {
    if (blockedByLock()) return;
    if (!sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }
    const dropped = Array.from(fileList);
    await waitForDeletes(pendingDeleteRef);
    await uploadBatch(
      dropped.map((file) => ({ file, relativePath: file.name })),
      [],
    );
  }

  /** A download error's JSON body; it arrives as a Blob. */
  async function downloadErrorBody(
    error: unknown,
  ): Promise<{ needsSudo?: boolean; sudoFailed?: boolean } | null> {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    try {
      if (data instanceof Blob) return JSON.parse(await data.text());
      if (data && typeof data === "object") return data as never;
    } catch {
      // Not JSON.
    }
    return null;
  }

  async function handleDownloadFile(file: FileItem) {
    if (!sshSessionId) return;

    const controller = new AbortController();
    const speed = new TransferSpeed(sshSessionId);
    const job = startFileJob({
      speed,
      kind: "download",
      name: file.name,
      hostId: currentHost?.id,
      stop: () => controller.abort(),
    });

    try {
      await ensureSSHConnection();

      const { downloadSSHFileStream } =
        await import("./api/ssh-file-operations-api");

      await downloadSSHFileStream(
        sshSessionId,
        file.path,
        ({ loaded, total }) => {
          if (controller.signal.aborted) return;
          job.update({
            progress:
              total !== undefined && total > 0
                ? { done: loaded, total, unit: "bytes" }
                : null,
          });
        },
        controller.signal,
        speed.id,
      );
      job.done();
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        job.stopped();
        return;
      }
      const body = await downloadErrorBody(error);
      if (body?.needsSudo) {
        job.stopped();
        if (body.sudoFailed) toast.error(t("fileManager.sudoAuthFailed"));
        setPendingSudoOperation({ type: "download", file });
        setSudoDialogOpen(true);
        return;
      }
      job.fail({ key: "jobs.detail.downloadFailed" });
      const err = error instanceof Error ? error : null;
      if (
        err?.message?.includes("connection") ||
        err?.message?.includes("established")
      ) {
        toast.error(
          t("fileManager.sshConnectionFailed", {
            name: currentHost?.name,
            ip: currentHost?.ip,
            port: currentHost?.port,
          }),
        );
      }
    }
  }

  async function handleDownloadFolder(folder: FileItem) {
    if (!sshSessionId) return;
    const controller = new AbortController();
    const speed = new TransferSpeed(sshSessionId);
    const job = startFileJob({
      speed,
      kind: "download",
      name: folder.name,
      hostId: currentHost?.id,
      stop: () => controller.abort(),
    });
    try {
      await ensureSSHConnection();
      const { downloadSSHFolder } =
        await import("./api/ssh-file-operations-api");
      await downloadSSHFolder(
        sshSessionId,
        folder.path,
        () => undefined,
        controller.signal,
        speed.id,
      );
      job.done();
    } catch (error: unknown) {
      if (controller.signal.aborted) {
        job.stopped();
        return;
      }
      job.fail({ key: "jobs.detail.downloadFailed" });
      const body = (await downloadErrorBody(error)) as {
        code?: string;
      } | null;
      const status = asHttpError(error).response?.status;
      toast.error(
        body?.code === "noArchiver"
          ? t("fileManager.folderDownloadNeedsArchiver")
          : status === 403
            ? t("fileManager.permissionDenied")
            : t("fileManager.failedToDownloadFile"),
      );
    }
  }

  async function handleDownloadSelection(items: FileItem[]) {
    if (
      items.some((item) => item.type === "directory") &&
      localPaneAvailable &&
      !isFtp
    ) {
      try {
        const destination =
          (localPaneOpen && localPanePath.current) ||
          (await getLocalHome()).home;
        const approved = await confirm({
          title: t("fileManager.downloadToLocalFolder"),
          description: destination,
          confirmLabel: t("fileManager.downloadFile"),
        });
        if (approved)
          await localTransfers.downloadRemoteItems(items, destination);
      } catch (error) {
        toast.error(t("fileManager.localDownloadFailed"), {
          description: getErrorMessage(error, String(error)),
        });
      }
      return;
    }
    items.filter((item) => item.type === "file").forEach(handleDownloadFile);
    // Without the desktop's local pane a folder comes down as one archive.
    if (!isFtp) {
      items
        .filter((item) => item.type === "directory")
        .forEach((folder) => void handleDownloadFolder(folder));
    }
  }

  function continueUpload(file: File, directory: string) {
    if (blockedByLock()) return;
    void uploadBatch([{ file, relativePath: file.name }], [], directory);
  }
  return {
    continueUpload,
    handleDownloadFile,
    handleFilesDropped,
    dragHandlers,
    handleRemoteItemsDroppedToLocal,
    handleLocalFilesDrop,
    handleItemsDropped,
    handleDownloadSelection,
  };
}

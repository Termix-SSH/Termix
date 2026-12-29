import { listSSHFiles } from "./api/ssh-file-operations-api";
import {
  getAdaptiveResourceBudget,
  markAdaptiveResourceUsed,
  runAdaptiveBackgroundTask,
} from "@/lib/adaptive-resource-budget";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { type SidebarItem } from "./FileManagerSidebar.tsx";
import { fileManagerApi } from "./api/client";
import { looksBinary } from "./lib/hex";
import { readRange } from "./lib/use-hex-blocks";
import {
  downloadSSHFile,
  identifySSHSymlink,
  readSSHFile,
  uploadSSHFile,
  writeSSHFile,
} from "./api/ssh-file-operations-api";
import { base64ToBytes } from "@/lib/base64";
import { sameBytes } from "./lib/save-conflict";
import { formatFileSize } from "./file-manager-utils.ts";
import {
  markFilePreviewUsed,
  preloadFilePreview,
  resolveFilePreviewKind,
} from "./file-preview-preload";
import type { FileItem } from "./host-types";
import type { DocumentView } from "./useFileDocuments";
import { shouldPrefetchFileContent } from "./lib/file-content-request-cache";
import { asHttpError } from "./lib/http-error";
import { subscribeLocalEvents } from "./lib/local-events";
import { canOpenInExternalEditor } from "./lib/local-files";
import { opensExternally } from "./lib/open-externally";
import type { useFilesBookmarks } from "./useFilesBookmarks";
import type { useFilesDirectory } from "./useFilesDirectory";
import type { useFilesSession } from "./useFilesSession";
import type { useFilesState } from "./useFilesState";
const LARGE_FILE_WARNING_SIZE = 50 * 1024 * 1024;
export function useFilesOpenFiles(
  stateActions: ReturnType<typeof useFilesState>,
  bookmarksActions: ReturnType<typeof useFilesBookmarks>,
  directoryActions: ReturnType<typeof useFilesDirectory>,
  sessionActions: ReturnType<typeof useFilesSession>,
  openDocument: (file: FileItem, view?: DocumentView) => void,
) {
  const {
    sshSessionId,
    initialFilePath,
    setCurrentPath,
    currentHost,
    t,
    confirm,
    directoryPrefetchRef,
    currentPathRef,
    openExternallyTypes,
    isVisible,
  } = stateActions;
  const { recordRecentFile } = bookmarksActions;
  const { navigateTo } = directoryActions;
  const { ensureSSHConnection } = sessionActions;

  const initialFileOpenedRef = useRef(false);
  useEffect(() => {
    if (!sshSessionId || !initialFilePath || initialFileOpenedRef.current)
      return;
    initialFileOpenedRef.current = true;

    const fileName = initialFilePath.split("/").pop() || initialFilePath;
    const fileDir =
      initialFilePath.lastIndexOf("/") > 0
        ? initialFilePath.substring(0, initialFilePath.lastIndexOf("/"))
        : "/";

    setCurrentPath(fileDir);

    const file: FileItem = {
      name: fileName,
      path: initialFilePath,
      type: "file",
    };

    openDocument(file);
  }, [
    sshSessionId,
    initialFilePath,
    initialFileOpenedRef,
    openDocument,
    setCurrentPath,
  ]);

  const handleSymlinkClick = async (file: FileItem) => {
    if (!currentHost || !sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }

    try {
      await ensureSSHConnection();
      const symlinkInfo = await identifySSHSymlink(sshSessionId, file.path);

      if (symlinkInfo.type === "directory") {
        navigateTo(symlinkInfo.target);
      } else if (symlinkInfo.type === "file") {
        openDocument({ ...file, type: "file", path: symlinkInfo.target });
      }
    } catch (error: unknown) {
      const httpError = asHttpError(error);
      toast.error(
        httpError.response?.data?.error ||
          httpError.message ||
          t("fileManager.failedToResolveSymlink"),
      );
    }
  };

  /** Looks at the start of a file whose name doesn't say what it is. */
  async function isBinaryFile(file: FileItem): Promise<boolean> {
    if (resolveFilePreviewKind(file.name) !== "unknown") return false;
    try {
      await ensureSSHConnection();
      const head = await readRange(sshSessionId!, file.path, 0, 4096);
      return looksBinary(head.data);
    } catch {
      // The editor says what is wrong, and asks for sudo if it has to.
      return false;
    }
  }

  async function confirmLargeFileOpen(file: FileItem) {
    if (!file.size || file.size <= LARGE_FILE_WARNING_SIZE) return true;

    return confirm({
      title: t("fileManager.largeFileWarning"),
      description: t("fileManager.largeFileWarningDesc", {
        size: formatFileSize(file.size),
      }),
      confirmLabel: t("fileManager.confirm"),
      destructive: false,
    });
  }

  // Open editor sessions by remote path. Saves are chained per path (across
  // reopen) so an older queued save can never land after a newer one.
  const externalEditsRef = useRef(
    new Map<string, { editId: string; unsubscribe?: () => void }>(),
  );
  const externalSavesRef = useRef(new Map<string, Promise<void>>());
  const externalOpenTokensRef = useRef(new Map<string, number>());
  const externalMountedRef = useRef(true);

  useEffect(() => {
    externalMountedRef.current = true;
    const edits = externalEditsRef.current;
    return () => {
      externalMountedRef.current = false;
      for (const edit of edits.values()) {
        edit.unsubscribe?.();
        closeExternalEdit(edit.editId);
      }
      edits.clear();
    };
  }, []);

  function closeExternalEdit(editId: string) {
    void fileManagerApi()
      .post("/local/editor/close", { editId })
      .catch(() => {});
  }

  async function handleOpenExternally(file: FileItem) {
    if (!canOpenInExternalEditor()) {
      toast.error(t("fileManager.externalEditorDesktopOnly"));
      return;
    }
    const tokens = externalOpenTokensRef.current;
    const token = (tokens.get(file.path) ?? 0) + 1;
    tokens.set(file.path, token);
    // A newer open of this path, or unmounting, makes this request stale.
    const isStale = () =>
      !externalMountedRef.current || tokens.get(file.path) !== token;
    try {
      if (!(await confirmLargeFileOpen(file))) return;
      await ensureSSHConnection();
      // Let saves from a previous session finish before reading the file back.
      await externalSavesRef.current.get(file.path);
      const data = await downloadSSHFile(sshSessionId!, file.path);
      // Text goes as UTF-8; anything else, like a picture, as base64 both ways.
      let content: string = data.content;
      let encoding: "utf8" | "base64" = "base64";
      try {
        content = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(base64ToBytes(data.content));
        encoding = "utf8";
      } catch {
        // Not text: kept as base64.
      }
      if (isStale()) return;
      const { data: result } = await fileManagerApi().post<{
        success: boolean;
        editId?: string;
        error?: string;
      }>("/local/editor/open", {
        fileName: file.name,
        content,
        encoding,
      });
      if (!result.success || !result.editId) {
        throw new Error(result.error || "Failed to open external editor");
      }
      if (isStale()) {
        closeExternalEdit(result.editId);
        return;
      }
      const previous = externalEditsRef.current.get(file.path);
      if (previous) {
        previous.unsubscribe?.();
        closeExternalEdit(previous.editId);
        externalEditsRef.current.delete(file.path);
      }
      const sessionId = sshSessionId!;
      const saves = externalSavesRef.current;
      let onHost = base64ToBytes(data.content);
      // Someone else may have changed it since, so ask before replacing that.
      const write = async (text: string, base64: boolean) => {
        const mine = base64
          ? base64ToBytes(text)
          : new TextEncoder().encode(text);
        const now = await downloadSSHFile(sessionId, file.path).catch(
          (error: { status?: number }) => {
            if (error.status === 404) return null;
            throw error;
          },
        );
        if (
          now &&
          !sameBytes(base64ToBytes(now.content), onHost) &&
          !(await confirm({
            title: t("fileManager.changedOnDiskTitle", { name: file.name }),
            description: t("fileManager.changedOnDiskExternal"),
            confirmLabel: t("fileManager.saveAnyway"),
          }))
        )
          return;
        if (base64) {
          await uploadSSHFile(
            sessionId,
            file.path.slice(0, file.path.lastIndexOf("/")) || "/",
            file.name,
            new File([mine as Uint8Array<ArrayBuffer>], file.name),
          );
        } else {
          await writeSSHFile(sessionId, file.path, text);
        }
        onHost = mine;
        toast.success(t("fileManager.fileSavedSuccessfully"));
      };
      const unsubscribe = subscribeLocalEvents((event) => {
        if (event.type !== "editor-saved" || event.editId !== result.editId) {
          return;
        }
        const next = (saves.get(file.path) ?? Promise.resolve()).then(() =>
          write(String(event.content), event.encoding === "base64").catch(
            (error: {
              message?: string;
              response?: { data?: { needsSudo?: boolean } };
            }) =>
              void toast.error(
                error.response?.data?.needsSudo
                  ? t("fileManager.permissionDenied")
                  : `${t("fileManager.failedToSaveFile")}: ${error.message || t("fileManager.unknownError")}`,
              ),
          ),
        );
        saves.set(file.path, next);
      });
      externalEditsRef.current.set(file.path, {
        editId: result.editId,
        unsubscribe,
      });
      toast.success(t("fileManager.externalEditorOpened"));
    } catch (error) {
      toast.error(
        `${t("fileManager.failedToOpenExternalEditor")}: ${error instanceof Error && error.message ? error.message : t("fileManager.unknownError")}`,
      );
    }
  }
  async function handleFileOpen(file: FileItem, view?: DocumentView) {
    if (file.type === "directory") {
      directoryPrefetchRef.current?.setForeground(
        file.path !== currentPathRef.current,
      );
      markAdaptiveResourceUsed("network", "directory-list");
      navigateTo(file.path);
      return;
    }

    if (file.type === "link" && file.linkTargetType === "directory") {
      // Open it under its own path, like other clients, so the folder tree
      // keeps following.
      navigateTo(file.path);
      return;
    }

    if (file.type === "link" && file.linkBroken) {
      toast.error(
        t("fileManager.links.brokenLink", {
          target: file.linkTarget ?? file.name,
        }),
      );
      return;
    }

    if (file.type === "link") {
      await handleSymlinkClick(file);
      return;
    }

    if (!sshSessionId) {
      toast.error(t("fileManager.noSSHConnection"));
      return;
    }

    // Following reads only the end, so neither check below applies.
    if (view?.follow) {
      await recordRecentFile(file);
      openDocument(file, view);
      return;
    }

    // The hex view reads only what is on screen, so size doesn't matter. A
    // line number means a search found text, so it isn't binary.
    if (view?.hex || (!view?.line && (await isBinaryFile(file)))) {
      await recordRecentFile(file);
      openDocument(file, { hex: true });
      return;
    }

    if (
      canOpenInExternalEditor() &&
      opensExternally(file.name, openExternallyTypes)
    ) {
      await handleOpenExternally(file);
      return;
    }

    if (!(await confirmLargeFileOpen(file))) return;

    markFilePreviewUsed(file.name);
    markAdaptiveResourceUsed(
      "network",
      file.size && file.size > 128 * 1024
        ? "file-content:medium"
        : "file-content:small",
    );
    await recordRecentFile(file);
    openDocument(file, view);
  }

  const prefetchFileIntent = useCallback(
    (file: FileItem) => {
      if (!sshSessionId || !isVisible) return;
      if (file.type === "directory") {
        directoryPrefetchRef.current?.intent(file.path);
        return;
      }
      const budget = getAdaptiveResourceBudget("network");
      if (shouldPrefetchFileContent(file, budget.maxPrefetchBytes)) {
        preloadFilePreview(file.name);
        runAdaptiveBackgroundTask(
          "network",
          file.size && file.size > 128 * 1024
            ? "file-content:medium"
            : "file-content:small",
          () => readSSHFile(sshSessionId, file.path),
          { estimatedBytes: file.size },
        );
      }
    },
    [sshSessionId, isVisible, directoryPrefetchRef],
  );

  async function handleSidebarFileOpen(sidebarItem: SidebarItem) {
    if (!sshSessionId) return;
    const parent =
      sidebarItem.path.slice(0, sidebarItem.path.lastIndexOf("/")) || "/";
    try {
      const { files } = await listSSHFiles(sshSessionId, parent);
      const file = files.find((entry) => entry.path === sidebarItem.path);
      if (file) {
        await handleFileOpen(file);
        return;
      }
      toast.error(t("fileManager.fileNotFound"));
    } catch {
      toast.error(t("fileManager.failedToLoadDirectory"));
    }
  }
  return {
    handleSidebarFileOpen,
    handleFileOpen,
    prefetchFileIntent,
    handleOpenExternally,
  };
}

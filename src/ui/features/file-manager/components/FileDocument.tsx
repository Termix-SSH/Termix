import { useTranslation } from "@/app-api";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { fileManagerApi } from "../api/client";
import {
  connectSSH,
  downloadSSHFileStream,
  getSSHStatus,
  readSSHFile,
  setSudoPassword,
  writeSSHFile,
} from "../api/ssh-file-operations-api";
import type { FileItem, SSHHost } from "../host-types";
import { isEditLocked, useEditLocked } from "../lib/edit-lock";
import { runDownloadJob } from "../lib/file-jobs";
import { subscribeLocalEvents } from "../lib/local-events";
import {
  canChooseExternalEditor,
  canOpenInExternalEditor,
} from "../lib/local-files";
import { SudoPasswordDialog } from "../SudoPasswordDialog.tsx";
import { ToolbarSelect } from "@/components/panel-layout";
import { resolveFilePreviewKind } from "../file-preview-preload";
import {
  editorBytes,
  editorEncodings,
  decodeEditorText,
  detectEncoding,
  encodeEditorText,
  type EditorEncoding,
} from "../lib/editor-encoding";
import { FileViewer } from "./FileViewer.tsx";
import { desktopBridge } from "@/lib/desktop-bridge";

export function FileDocument({
  file,
  sshSessionId,
  sshHost,
  onFileNotFound,
  onTooLarge,
  onClose,
  onDirtyChange,
  line,
  lineNonce,
}: {
  file: FileItem;
  /** Opens at this line. lineNonce asks for it again. */
  line?: number;
  lineNonce?: number;
  sshSessionId: string;
  sshHost: SSHHost;
  onFileNotFound?: (file: FileItem) => void;
  /** Too big to edit, so it is shown another way. */
  onTooLarge?: () => void;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();

  const [encoding, setEncoding] = useState<EditorEncoding>("UTF-8");
  const lastRead = useRef({ content: "", encoding: "utf8" });
  const kind = resolveFilePreviewKind(file.name);
  const textFile = ["code", "text", "markdown", "unknown"].includes(kind);
  function displayRead(
    raw: { content: string; encoding?: string },
    preferred?: EditorEncoding,
  ) {
    const original = { content: raw.content, encoding: raw.encoding || "utf8" };
    if (!textFile) {
      lastRead.current = original;
      return raw.content;
    }
    const bytes = editorBytes(raw.content, raw.encoding);
    const charset = preferred ?? detectEncoding(bytes);
    const value = decodeEditorText(bytes, charset);
    lastRead.current = original;
    setEncoding(charset);
    return value;
  }
  const [content, setContent] = useState<string>("");
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isEditable, setIsEditable] = useState(false);
  const editLocked = useEditLocked(sshHost?.id);
  const saveCheck = useSaveCheck();
  // null means no unsaved edit, so an emptied file still counts as a change.
  const [pendingContent, setPendingContent] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  useEffect(() => {
    onDirtyChange?.(pendingContent !== null && pendingContent !== content);
  }, [onDirtyChange, content, pendingContent]);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const externalEditorRef = useRef<{
    editId: string;
    unsubscribe?: () => void;
  } | null>(null);

  const ensureSSHConnection = async () => {
    const status = await getSSHStatus(sshSessionId);

    if (!status.connected) {
      await connectSSH(sshSessionId, {
        hostId: sshHost.id,
        connectionOrigin: sshHost.connectionOrigin,
        syncId: sshHost.syncId ?? null,
        ip: sshHost.ip,
        port: sshHost.port,
        username: sshHost.username,
        password: sshHost.password,
        sshKey: sshHost.key,
        keyPassword: sshHost.keyPassword,
        authType: sshHost.authType,
        credentialId: sshHost.credentialId,
        userId: sshHost.userId,
      });
    }
  };

  useEffect(() => {
    let active = true;
    const loadFileContent = async () => {
      if (file.type !== "file") return;

      try {
        setIsLoading(true);

        await ensureSSHConnection();

        const response = await readSSHFile(sshSessionId, file.path);
        if (!active) return;
        const fileContent = displayRead(response);

        setContent(fileContent);
        setPendingContent(null);
        setResetKey((k) => k + 1);

        if (!file.size) {
          const contentSize = new Blob([fileContent]).size;
          file.size = contentSize;
        }

        const mediaExtensions = [
          "jpg",
          "jpeg",
          "png",
          "gif",
          "bmp",
          "svg",
          "webp",
          "tiff",
          "ico",
          "mp3",
          "wav",
          "ogg",
          "aac",
          "flac",
          "m4a",
          "wma",
          "mp4",
          "avi",
          "mov",
          "wmv",
          "flv",
          "mkv",
          "webm",
          "m4v",
          "zip",
          "rar",
          "7z",
          "tar",
          "gz",
          "bz2",
          "xz",
          "exe",
          "dll",
          "so",
          "dylib",
          "bin",
          "iso",
        ];

        const extension = file.name.split(".").pop()?.toLowerCase();
        setIsEditable(textFile && !mediaExtensions.includes(extension || ""));
      } catch (error: unknown) {
        if (!active) return;
        const err = error as {
          message?: string;
          isFileNotFound?: boolean;
          response?: {
            status?: number;
            data?: {
              tooLarge?: boolean;
              error?: string;
              fileNotFound?: boolean;
            };
          };
        };
        const errorData = err?.response?.data;
        if (errorData?.tooLarge && onTooLarge) {
          onTooLarge();
        } else if (errorData?.tooLarge) {
          toast.error(
            t("fileManager.fileTooLarge", { error: errorData.error }),
            {
              duration: 10000,
            },
          );
        } else if (
          err.message?.includes("connection") ||
          err.message?.includes("established")
        ) {
          toast.error(
            t("fileManager.sshConnectionFailed", {
              name: sshHost.name,
              ip: sshHost.ip,
              port: sshHost.port,
            }),
          );
        } else {
          const errorMessage =
            errorData?.error || err.message || "Unknown error";
          const isFileNotFound =
            err.isFileNotFound ||
            errorData?.fileNotFound ||
            err.response?.status === 404 ||
            errorMessage.includes("File not found") ||
            errorMessage.includes("No such file or directory") ||
            errorMessage.includes("cannot access") ||
            errorMessage.includes("not found") ||
            errorMessage.includes("Resource not found");

          if (isFileNotFound && onFileNotFound) {
            onFileNotFound(file);
            toast.error(
              t("fileManager.fileNotFoundAndRemoved", { name: file.name }),
            );

            onClose();
            return;
          } else {
            toast.error(
              t("fileManager.failedToLoadFile", {
                error: errorMessage.includes("Server error occurred")
                  ? t("fileManager.serverErrorOccurred")
                  : errorMessage,
              }),
            );
          }
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadFileContent();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only for another file or session, the callbacks change every render
  }, [file, sshSessionId, sshHost]);

  const handleRevert = async () => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    await saves.current;
    const loadFileContent = async () => {
      if (file.type !== "file") return;

      try {
        setIsLoading(true);

        await ensureSSHConnection();

        const response = await readSSHFile(sshSessionId, file.path, {
          force: true,
        });
        const fileContent = displayRead(response, encoding);
        setContent(fileContent);
        setPendingContent(null);
        setResetKey((k) => k + 1);

        if (!file.size) {
          const contentSize = new Blob([fileContent]).size;
          file.size = contentSize;
        }
      } catch (error: unknown) {
        const err = error as { message?: string };
        toast.error(
          `${t("fileManager.failedToLoadFile")}: ${err.message || t("fileManager.unknownError")}`,
        );
      } finally {
        setIsLoading(false);
      }
    };

    loadFileContent();
  };

  const [sudoSaveContent, setSudoSaveContent] = useState<string | null>(null);

  const handleSudoSave = async (password: string) => {
    const pending = sudoSaveContent;
    setSudoSaveContent(null);
    if (pending === null) return;
    try {
      await setSudoPassword(sshSessionId, password);
    } catch {
      toast.error(t("fileManager.sudoAuthFailed"));
      return;
    }
    await handleSave(pending);
  };

  const saves = useRef(Promise.resolve());
  function handleSave(newContent: string, auto = false) {
    saves.current = saves.current.then(() => save(newContent, auto));
    return saves.current;
  }
  const save = async (newContent: string, auto: boolean) => {
    if (isEditLocked(sshHost?.id)) {
      if (!auto) toast.info(t("fileManager.lockedNotice"));
      return;
    }
    try {
      if (auto) {
        if (!(await saveCheck.quiet(file.path, newContent))) return;
      } else if (!(await saveCheck.ask(file.path, newContent))) return;
      setIsSaving(true);

      await ensureSSHConnection();

      const remote = await readSSHFile(sshSessionId, file.path, {
        force: true,
      });
      const original = editorBytes(
        lastRead.current.content,
        lastRead.current.encoding,
      );
      const latest = editorBytes(remote.content, remote.encoding);
      if (
        latest.length !== original.length ||
        !latest.every((value, i) => value === original[i])
      ) {
        toast.error(t("fileManager.changedOnDisk"));
        return;
      }
      const encoded = encodeEditorText(newContent, encoding);
      await writeSSHFile(
        sshSessionId,
        file.path,
        encoded.content,
        undefined,
        undefined,
        encoded.encoding,
      );
      lastRead.current = encoded;
      setContent(newContent);
      setPendingContent((current) => (current === newContent ? null : current));

      toast.success(
        t(
          auto
            ? "fileManager.fileAutoSaved"
            : "fileManager.fileSavedSuccessfully",
        ),
      );
    } catch (error: unknown) {
      const err = error as {
        message?: string;
        response?: { data?: { needsSudo?: boolean } };
      };
      if (err.response?.data?.needsSudo) {
        setSudoSaveContent(newContent);
      } else if (
        err.message?.includes("connection") ||
        err.message?.includes("established")
      ) {
        toast.error(
          t("fileManager.sshConnectionFailed", {
            name: sshHost.name,
            ip: sshHost.ip,
            port: sshHost.port,
          }),
        );
      } else {
        toast.error(
          `${t("fileManager.failedToSaveFile")}: ${err.message || t("fileManager.unknownError")}`,
        );
      }
    } finally {
      setIsSaving(false);
    }
  };

  const closeExternalEditor = async () => {
    const session = externalEditorRef.current;
    if (!session) return;

    session.unsubscribe?.();
    externalEditorRef.current = null;

    try {
      await fileManagerApi().post("/local/editor/close", {
        editId: session.editId,
      });
    } catch {
      // The editor may already be closed
    }
  };

  const handleOpenExternalEditor = async () => {
    if (!canOpenInExternalEditor()) {
      toast.error(t("fileManager.externalEditorDesktopOnly"));
      return;
    }

    try {
      await closeExternalEditor();
      const { data: result } = await fileManagerApi().post<{
        success: boolean;
        editId?: string;
        error?: string;
      }>("/local/editor/open", {
        fileName: file.name,
        content: pendingContent ?? content,
        encoding: "utf8",
      });

      if (!result.success || !result.editId) {
        throw new Error(result.error || "Failed to open external editor");
      }

      const unsubscribe = subscribeLocalEvents((event) => {
        if (event.type !== "editor-saved" || event.editId !== result.editId) {
          return;
        }
        void handleSave(String(event.content));
      });

      externalEditorRef.current = {
        editId: result.editId,
        unsubscribe,
      };
      toast.success(t("fileManager.externalEditorOpened"));
    } catch (error: unknown) {
      const err = error as { message?: string };
      toast.error(
        `${t("fileManager.failedToOpenExternalEditor")}: ${
          err.message || t("fileManager.unknownError")
        }`,
      );
    }
  };

  const handleChooseExternalEditor = async () => {
    const bridge = desktopBridge();
    if (!bridge || !canChooseExternalEditor()) {
      toast.error(t("fileManager.externalEditorDesktopOnly"));
      return;
    }

    try {
      const result = await bridge.showOpenDialog({
        title: t("fileManager.chooseExternalEditor"),
        properties: ["openFile"],
      });
      const editorPath = result.filePaths?.[0];
      if (result.canceled || !editorPath) return;

      const saved = await bridge.setSetting(
        "fileManager.externalEditorPath",
        editorPath,
      );
      if (!saved.success) throw new Error(saved.error);
      toast.success(t("fileManager.externalEditorSelected"));
    } catch (error: unknown) {
      const err = error as { message?: string };
      toast.error(
        `${t("fileManager.failedToSelectExternalEditor")}: ${
          err.message || t("fileManager.unknownError")
        }`,
      );
    }
  };

  const handleContentChange = (newContent: string) => {
    setPendingContent(newContent);

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }

    if (newContent !== content) {
      // handleSave shows its own result, success or failure.
      autoSaveTimerRef.current = setTimeout(() => {
        void handleSave(newContent, true);
      }, 60000);
    }
  };

  useEffect(() => {
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
      void closeExternalEditor();
    };
  }, []);

  const handleDownload = async () => {
    try {
      await runDownloadJob({
        sessionId: sshSessionId,
        name: file.name,
        hostId: sshHost.id,
        run: async (onProgress, signal, transfer) => {
          await ensureSSHConnection();
          signal.throwIfAborted();
          await downloadSSHFileStream(
            sshSessionId,
            file.path,
            onProgress,
            signal,
            transfer,
          );
        },
      });
    } catch (error: unknown) {
      const err = error as { message?: string };
      if (
        err.message?.includes("connection") ||
        err.message?.includes("established")
      ) {
        toast.error(
          t("fileManager.sshConnectionFailed", {
            name: sshHost.name,
            ip: sshHost.ip,
            port: sshHost.port,
          }),
        );
      } else {
        toast.error(
          `${t("fileManager.downloadFileFailed")}: ${
            err.message || t("fileManager.unknownError")
          }`,
        );
      }
    }
  };

  return (
    <>
      <FileViewer
        file={file}
        content={pendingContent ?? content}
        savedContent={content}
        isLoading={isLoading}
        isSaving={isSaving}
        resetKey={resetKey}
        encodingControl={
          isEditable &&
          textFile && (
            <ToolbarSelect
              label={t("fileManager.encoding")}
              value={encoding}
              options={editorEncodings.map((value) => ({
                value,
                label: value,
              }))}
              disabled={
                isSaving ||
                (pendingContent !== null && pendingContent !== content)
              }
              onChange={(value) => {
                try {
                  setContent(displayRead(lastRead.current, value));
                  setPendingContent(null);
                  setResetKey((k) => k + 1);
                } catch {
                  toast.error(t("fileManager.encodingMismatch"));
                }
              }}
            />
          )
        }
        onRevert={handleRevert}
        line={line}
        lineNonce={lineNonce}
        isEditable={isEditable && !editLocked}
        onContentChange={handleContentChange}
        onSave={(newContent) => handleSave(newContent)}
        onDownload={handleDownload}
        onOpenExternal={
          canOpenInExternalEditor() && isEditable
            ? handleOpenExternalEditor
            : undefined
        }
        onChooseExternalEditor={
          canChooseExternalEditor() && isEditable
            ? handleChooseExternalEditor
            : undefined
        }
      />
      <SudoPasswordDialog
        open={sudoSaveContent !== null}
        onOpenChange={(open) => {
          if (!open) setSudoSaveContent(null);
        }}
        onSubmit={(password) => void handleSudoSave(password)}
      />
    </>
  );
}

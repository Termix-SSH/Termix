import { useTranslation } from "@/app-api";
import { useSaveCheck } from "@/components/editor-lint/use-save-check";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { fileManagerApi } from "../api/client";
import { reconnectHost } from "../reconnect-host";
import {
  downloadSSHFileStream,
  readSSHFile,
  setSudoPassword,
  writeSSHFile,
} from "../api/ssh-file-operations-api";
import type { FileItem, SSHHost } from "../host-types";
import { isEditLocked, useEditLocked } from "../lib/edit-lock";
import {
  isConnectionError,
  isMissingFile,
  serverMessage,
} from "../lib/file-errors";
import { isSaveConflict, sameBytes } from "../lib/save-conflict";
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
  previewContent,
  editorEncodings,
  decodeEditorText,
  detectEncoding,
  encodeEditorText,
  keepLineEnds,
  type EditorEncoding,
} from "../lib/editor-encoding";
import { FileViewer } from "./FileViewer.tsx";
import { desktopBridge } from "@/lib/desktop-bridge";

/** Shown in a viewer of their own, so never edited as text. */
const MEDIA_EXTENSIONS = new Set(
  (
    "jpg jpeg png gif bmp svg webp tiff ico mp3 wav ogg aac flac m4a wma " +
    "mp4 avi mov wmv flv mkv webm m4v zip rar 7z tar gz bz2 xz exe dll so " +
    "dylib bin iso"
  ).split(" "),
);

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
      // An SVG or a plain PDF arrives as text.
      return previewContent(raw.content, raw.encoding);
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
  const [loadError, setLoadError] = useState<string>();
  const [sudoRead, setSudoRead] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const sudoTriedFor = useRef("");
  const editLocked = useEditLocked(sshHost);
  const saveCheck = useSaveCheck();
  const confirm = useConfirm();
  // null means no unsaved edit, so an emptied file still counts as a change.
  const [pendingContent, setPendingContent] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  // The list's size and date are old once the file is saved here.
  const [savedSize, setSavedSize] = useState<number | null>(null);
  const shownFile = useMemo(
    () =>
      savedSize === null
        ? file
        : { ...file, size: savedSize, modified: undefined },
    [file, savedSize],
  );
  useEffect(() => {
    onDirtyChange?.(pendingContent !== null && pendingContent !== content);
  }, [onDirtyChange, content, pendingContent]);
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const externalEditorRef = useRef<{
    editId: string;
    unsubscribe?: () => void;
  } | null>(null);

  /** Puts what was just read in the editor, dropping unsaved edits. */
  const showRead = (
    response: { content: string; encoding?: string },
    preferred?: EditorEncoding,
  ) => {
    const shown = displayRead(response, preferred);
    setContent(shown);
    setPendingContent(null);
    setResetKey((k) => k + 1);
    if (!file.size) file.size = new Blob([shown]).size;
  };

  const connectionFailed = () =>
    t("fileManager.sshConnectionFailed", {
      name: sshHost.name,
      ip: sshHost.ip,
      port: sshHost.port,
    });

  const reportLoadError = (error: unknown) => {
    const data = (
      error as {
        response?: {
          data?: { tooLarge?: boolean; needsSudo?: boolean; error?: string };
        };
      }
    ).response?.data;
    if (data?.tooLarge) {
      if (onTooLarge) return onTooLarge();
      const message = t("fileManager.fileTooLarge", { error: data.error });
      setLoadError(message);
      toast.error(message, { duration: 10000 });
    } else if (data?.needsSudo && sudoTriedFor.current !== file.path) {
      setLoadError(t("fileManager.permissionDenied"));
      setSudoRead(true);
    } else if (isConnectionError(error)) {
      setLoadError(connectionFailed());
      toast.error(connectionFailed());
    } else if (isMissingFile(error) && onFileNotFound) {
      onFileNotFound(file);
      toast.error(t("fileManager.fileNotFoundAndRemoved", { name: file.name }));
      onClose();
    } else {
      const message = serverMessage(error) || t("fileManager.unknownError");
      const failed = t("fileManager.failedToLoadFile", {
        error: message.includes("Server error occurred")
          ? t("fileManager.serverErrorOccurred")
          : message,
      });
      setLoadError(failed);
      toast.error(failed);
    }
  };

  const handleSudoRead = async (password: string) => {
    setSudoRead(false);
    try {
      await setSudoPassword(sshSessionId, password);
    } catch {
      toast.error(t("fileManager.sudoAuthFailed"));
      return;
    }
    sudoTriedFor.current = file.path;
    setReadAttempt((n) => n + 1);
  };

  useEffect(() => {
    let active = true;
    const loadFileContent = async () => {
      if (file.type !== "file") return;
      try {
        setIsLoading(true);
        setLoadError(undefined);
        setSudoRead(false);
        await reconnectHost(sshSessionId, sshHost, t);
        const response = await readSSHFile(sshSessionId, file.path);
        if (!active) return;
        showRead(response);
        const extension = file.name.split(".").pop()?.toLowerCase();
        setIsEditable(textFile && !MEDIA_EXTENSIONS.has(extension || ""));
      } catch (error: unknown) {
        if (active) reportLoadError(error);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadFileContent();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only for another file or session, the callbacks change every render
  }, [file, sshSessionId, sshHost, readAttempt]);

  const handleRevert = async () => {
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    await saves.current;
    if (file.type !== "file") return;
    try {
      setIsLoading(true);
      await reconnectHost(sshSessionId, sshHost, t);
      const response = await readSSHFile(sshSessionId, file.path, {
        force: true,
      });
      showRead(response, encoding);
    } catch (error: unknown) {
      toast.error(
        t("fileManager.failedToLoadFile", {
          error: serverMessage(error) || t("fileManager.unknownError"),
        }),
      );
    } finally {
      setIsLoading(false);
    }
  };

  /** An auto save never replaces someone else's change, a save asks first. */
  const mayOverwrite = async (auto: boolean) => {
    if (auto) {
      toast.error(t("fileManager.changedOnDisk"));
      return false;
    }
    return confirm({
      title: t("fileManager.changedOnDiskTitle", { name: file.name }),
      description: t("fileManager.changedOnDiskDescription"),
      confirmLabel: t("fileManager.saveAnyway"),
    });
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
  const latestSave = useRef(handleSave);
  latestSave.current = handleSave;
  function handleSave(newContent: string, auto = false) {
    saves.current = saves.current.then(() => save(newContent, auto));
    return saves.current;
  }
  const save = async (newContent: string, auto: boolean) => {
    if (isEditLocked(sshHost)) {
      if (!auto) toast.info(t("fileManager.lockedNotice"));
      return;
    }
    try {
      if (auto) {
        if (!(await saveCheck.quiet(file.path, newContent))) return;
      } else if (!(await saveCheck.ask(file.path, newContent))) return;
      setIsSaving(true);

      await reconnectHost(sshSessionId, sshHost, t);

      const remote = await readSSHFile(sshSessionId, file.path, {
        force: true,
      });
      const original = editorBytes(
        lastRead.current.content,
        lastRead.current.encoding,
      );
      const latest = editorBytes(remote.content, remote.encoding);
      if (!sameBytes(latest, original) && !(await mayOverwrite(auto))) return;
      const text = keepLineEnds(newContent, content);
      const encoded = encodeEditorText(text, encoding);
      const write = (expected?: string) =>
        writeSSHFile(
          sshSessionId,
          file.path,
          encoded.content,
          undefined,
          undefined,
          encoded.encoding,
          expected,
        );
      try {
        await write(remote.version);
      } catch (error) {
        // Changed between the check above and the write.
        if (!isSaveConflict(error)) throw error;
        if (!(await mayOverwrite(auto))) return;
        await write();
      }
      lastRead.current = encoded;
      setSavedSize(editorBytes(encoded.content, encoded.encoding).length);
      setContent(text);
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
      } else if (isConnectionError(error)) {
        toast.error(connectionFailed());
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
        // The built-in editor holds its own text, so it has to take it again.
        void latestSave
          .current(String(event.content))
          .then(() => setResetKey((key) => key + 1));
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
          await reconnectHost(sshSessionId, sshHost, t);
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
      if (isConnectionError(error)) {
        toast.error(connectionFailed());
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
        file={shownFile}
        content={pendingContent ?? content}
        savedContent={content}
        loadError={loadError}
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
        open={sudoSaveContent !== null || sudoRead}
        onOpenChange={(open) => {
          if (open) return;
          setSudoSaveContent(null);
          setSudoRead(false);
        }}
        onSubmit={(password) =>
          void (sudoRead ? handleSudoRead(password) : handleSudoSave(password))
        }
      />
    </>
  );
}

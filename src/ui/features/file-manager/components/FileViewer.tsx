/* eslint-disable react-hooks/exhaustive-deps */
import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { Kbd, KbdKey } from "@/components/kbd";
import { LoadingState } from "@/components/loading-state";
import { cn } from "@/lib/utils";
import {
  AlertIcon,
  CheckIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  GearIcon,
  LinkExternalIcon,
  PencilIcon,
  SearchIcon,
  TypographyIcon,
  UndoIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@/components/icons";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { formatPreviewSize } from "../file-manager-utils";
import {
  loadAudioPreview,
  loadCodeEditor,
  loadImagePreview,
  loadMarkdownRenderer,
  loadPdfPreview,
} from "../file-preview-preload";
import { shortcutKey } from "../lib/shortcut-key";
import type { CodeEditorHandle } from "@/components/code-editor";

const ArchivePreview = lazy(() => import("./ArchivePreview"));
const CodeEditor = lazy(loadCodeEditor);
const ImagePreview = lazy(loadImagePreview);
const MarkdownRenderer = lazy(loadMarkdownRenderer);
const PdfPreview = lazy(loadPdfPreview);
const AudioPreview = lazy(loadAudioPreview);

import type { FileViewerProps } from "./file-viewer-types";
import { getFileType } from "./file-kind";

import { kit } from "@/components/kit-looks";
function PreviewFallback({ label }: { label: string }) {
  return (
    <div className="h-full flex items-center justify-center">
      <LoadingState label={label} />
    </div>
  );
}

export function FileViewer({
  file,
  content = "",
  savedContent = "",
  isLoading = false,
  isSaving = false,
  isEditable = false,
  resetKey,
  onContentChange,
  onSave,
  encodingControl,
  onRevert,
  onDownload,
  onOpenExternal,
  onChooseExternalEditor,
  onMediaDimensionsChange,
}: FileViewerProps) {
  const { t } = useTranslation();
  const [editedContent, setEditedContent] = useState(content);
  const [, setOriginalContent] = useState(savedContent || content);
  const [hasChanges, setHasChanges] = useState(false);
  const [showLargeFileWarning, setShowLargeFileWarning] = useState(false);
  const [forceShowAsText, setForceShowAsText] = useState(false);
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [markdownEditMode, setMarkdownEditMode] = useState(false);
  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    const stored = localStorage.getItem("fileManagerEditorFontSize");
    return stored ? parseInt(stored, 10) : 14;
  });
  const editorRef = useRef<CodeEditorHandle | null>(null);

  const MIN_FONT_SIZE = 8;
  const MAX_FONT_SIZE = 32;

  const decreaseFontSize = () => {
    setEditorFontSize((prev) => {
      const next = Math.max(MIN_FONT_SIZE, prev - 1);
      localStorage.setItem("fileManagerEditorFontSize", String(next));
      return next;
    });
  };

  const increaseFontSize = () => {
    setEditorFontSize((prev) => {
      const next = Math.min(MAX_FONT_SIZE, prev + 1);
      localStorage.setItem("fileManagerEditorFontSize", String(next));
      return next;
    });
  };

  const fileTypeInfo = getFileType(file.name);

  const WARNING_SIZE = 50 * 1024 * 1024;
  const MAX_SIZE = Number.MAX_SAFE_INTEGER;

  const shouldShowAsText =
    fileTypeInfo.type === "text" ||
    fileTypeInfo.type === "code" ||
    (fileTypeInfo.type === "unknown" &&
      (forceShowAsText || !file.size || file.size <= WARNING_SIZE));

  const isLargeFile = file.size && file.size > WARNING_SIZE;
  const isTooLarge = file.size && file.size > MAX_SIZE;

  useEffect(() => {
    setEditedContent(content);
    if (savedContent) {
      setOriginalContent(savedContent);
    }
  }, [file.name, file.path, resetKey]);

  useEffect(() => {
    setHasChanges(content !== savedContent);

    if (fileTypeInfo.type === "unknown" && isLargeFile && !forceShowAsText) {
      setShowLargeFileWarning(true);
    } else {
      setShowLargeFileWarning(false);
    }
  }, [content, savedContent, fileTypeInfo.type, isLargeFile, forceShowAsText]);

  const handleContentChange = (newContent: string) => {
    setEditedContent(newContent);
    setHasChanges(newContent !== savedContent);
    onContentChange?.(newContent);
  };

  const handleSave = () => {
    if (isSaving) return;
    onSave?.(editedContent);
  };

  const handleRevert = () => {
    if (onRevert) {
      onRevert();
    } else {
      setEditedContent(savedContent);
      setHasChanges(false);
    }
  };

  useEffect(() => {
    if (!editorFocused || !isEditable) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey;
      if (isCtrl && shortcutKey(e).toLowerCase() === "s") {
        e.preventDefault();
        e.stopPropagation();
        handleSave();
      }
    };

    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [editorFocused, isEditable, handleSave]);

  const handleConfirmOpenAsText = () => {
    setForceShowAsText(true);
    setShowLargeFileWarning(false);
  };

  const handleCancelOpenAsText = () => {
    setShowLargeFileWarning(false);
  };

  if (isLoading) {
    return (
      <div className="h-full flex items-center justify-center">
        <LoadingState label={t("fileManager.loadingFile")} />
      </div>
    );
  }

  return (
    <div className={`h-full flex flex-col ${kit.content}`}>
      <div className={`flex-shrink-0 px-3 py-2 ${kit.lineBottom}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={cn(`p-2 ${kit.hoverFill}`, fileTypeInfo.color)}>
              {fileTypeInfo.icon}
            </div>
            <div>
              <h3 className="font-strong text-fg">{file.name}</h3>
              <div className="flex items-center gap-4 text-normal text-fg-dim">
                <span>{formatPreviewSize(file.size, t)}</span>
                {file.modified && (
                  <span>
                    {t("fileManager.modified")}: {file.modified}
                  </span>
                )}
                <span
                  className={cn(
                    "px-2 py-1 rounded-pill text-small",
                    fileTypeInfo.color,
                    kit.hoverFill,
                  )}
                >
                  {fileTypeInfo.type.toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          <div className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-2">
            {encodingControl}
            {isEditable && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => editorRef.current?.openSearchPanel()}
                className="flex items-center gap-2"
                title={t("fileManager.searchInFile")}
                aria-label={t("fileManager.searchInFile")}
              >
                <SearchIcon className="w-4 h-4" />
              </Button>
            )}
            {isEditable && (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={decreaseFontSize}
                  disabled={editorFontSize <= MIN_FONT_SIZE}
                  title={t("fileManager.decreaseFontSize")}
                  aria-label={t("fileManager.decreaseFontSize")}
                  className="w-control h-control p-0"
                >
                  <ZoomOutIcon className="w-4 h-4" />
                </Button>
                <span className="text-small text-fg-dim w-control text-center select-none">
                  {editorFontSize}px
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={increaseFontSize}
                  disabled={editorFontSize >= MAX_FONT_SIZE}
                  title={t("fileManager.increaseFontSize")}
                  aria-label={t("fileManager.increaseFontSize")}
                  className="w-control h-control p-0"
                >
                  <ZoomInIcon className="w-4 h-4" />
                </Button>
              </div>
            )}
            {isEditable && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowKeyboardShortcuts(!showKeyboardShortcuts)}
                className="flex items-center gap-2"
                title={t("fileManager.showKeyboardShortcuts")}
                aria-label={t("fileManager.showKeyboardShortcuts")}
              >
                <TypographyIcon className="w-4 h-4" />
              </Button>
            )}
            {hasChanges && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleRevert}
                  disabled={isSaving}
                  className="flex items-center gap-2"
                >
                  <UndoIcon className="w-4 h-4" />
                  {t("fileManager.revert")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleSave}
                  disabled={isSaving}
                  className={`flex items-center gap-2 text-accent hover:text-accent dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
                >
                  <CheckIcon className="w-4 h-4" />
                  {t("common.save")}
                </Button>
              </>
            )}
            {onDownload && (
              <Button
                variant="outline"
                size="sm"
                onClick={onDownload}
                className="flex items-center gap-2"
              >
                <DownloadIcon className="w-4 h-4" />
                {t("fileManager.download")}
              </Button>
            )}
            {isEditable && onOpenExternal && (
              <div className="flex items-center gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onOpenExternal}
                  className="flex items-center gap-2"
                >
                  <LinkExternalIcon className="w-4 h-4" />
                  {t("fileManager.openExternalEditor")}
                </Button>
                {onChooseExternalEditor && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={onChooseExternalEditor}
                    className="h-control w-control p-0"
                    title={t("fileManager.chooseExternalEditor")}
                    aria-label={t("fileManager.chooseExternalEditor")}
                  >
                    <GearIcon className="w-4 h-4" />
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {showKeyboardShortcuts && isEditable && (
        <div className={`flex-shrink-0 p-4 ${kit.hoverFill} ${kit.lineBottom}`}>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-normal font-strong">
              {t("fileManager.keyboardShortcuts")}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowKeyboardShortcuts(false)}
              className="h-6 w-6 p-0"
              title={t("common.close")}
              aria-label={t("common.close")}
            >
              ×
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-small">
            <div className="space-y-2">
              <h4 className="font-strong text-fg-dim">
                {t("fileManager.searchAndReplace")}
              </h4>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span>{t("fileManager.search")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+F
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.replace")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+H
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.findNext")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      F3
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.findPrevious")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Shift+F3
                    </KbdKey>
                  </Kbd>
                </div>
              </div>
            </div>
            <div className="space-y-2">
              <h4 className="font-strong text-fg-dim">
                {t("fileManager.editing")}
              </h4>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span>{t("fileManager.save")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+S
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.selectAll")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+A
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.undo")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+Z
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.redo")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+Y
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.toggleComment")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+/
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.autoComplete")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Ctrl+Space
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.moveLineUp")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Alt+↑
                    </KbdKey>
                  </Kbd>
                </div>
                <div className="flex justify-between">
                  <span>{t("fileManager.moveLineDown")}</span>
                  <Kbd
                    className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                  >
                    <KbdKey
                      className={`px-2 py-1 rounded-control text-small ${kit.content}`}
                    >
                      Alt+↓
                    </KbdKey>
                  </Kbd>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-hidden">
        {showLargeFileWarning && (
          <div
            className={`h-full flex items-center justify-center ${kit.content}`}
          >
            <div
              className={`p-6 max-w-dialog mx-4 ${kit.content} ${kit.errorBox}`}
            >
              <div className="flex items-start gap-3 mb-4">
                <AlertIcon className="w-6 h-6 text-error flex-shrink-0 mt-0" />
                <div>
                  <h3 className="font-strong text-fg mb-2">
                    {t("fileManager.largeFileWarning")}
                  </h3>
                  <p className="text-normal text-fg-dim mb-3">
                    {t("fileManager.largeFileWarningDesc", {
                      size: formatPreviewSize(file.size, t),
                    })}
                  </p>
                  {isTooLarge ? (
                    <div className={`p-3 mb-4 ${kit.errorBox}`}>
                      <p className="text-normal text-error font-strong">
                        {t("fileManager.fileTooLarge")}
                      </p>
                    </div>
                  ) : (
                    <p className="text-normal text-fg-dim mb-4">
                      {t("fileManager.confirmOpenAsText")}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex gap-3">
                {!isTooLarge && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleConfirmOpenAsText}
                    className={`flex items-center gap-2 text-accent hover:text-accent dark:bg-transparent ${kit.pickedColor} ${kit.hoverSelected}`}
                  >
                    <FileIcon className="w-4 h-4" />
                    {t("fileManager.openAsText")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onDownload}
                  className="flex items-center gap-2"
                >
                  <DownloadIcon className="w-4 h-4" />
                  {t("fileManager.downloadInstead")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleCancelOpenAsText}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            </div>
          </div>
        )}

        {fileTypeInfo.type === "archive" && !isLoading && (
          <Suspense fallback={<LoadingState />}>
            <ArchivePreview content={content} />
          </Suspense>
        )}

        {fileTypeInfo.type === "image" && !showLargeFileWarning && (
          <Suspense
            fallback={<PreviewFallback label={t("fileManager.loadingImage")} />}
          >
            <ImagePreview
              content={content}
              fileName={file.name}
              onDownload={onDownload}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </Suspense>
        )}

        {shouldShowAsText && !showLargeFileWarning && (
          <div className="h-full flex flex-col">
            {isEditable ? (
              <Suspense
                fallback={
                  <PreviewFallback label={t("fileManager.loadingEditor")} />
                }
              >
                <CodeEditor
                  ref={editorRef}
                  fileName={file.name}
                  value={editedContent}
                  onChange={handleContentChange}
                  onFocus={() => setEditorFocused(true)}
                  onBlur={() => setEditorFocused(false)}
                  placeholder={t("fileManager.startTyping")}
                  fontSize={editorFontSize}
                />
              </Suspense>
            ) : (
              <div
                className={`h-full p-4 font-mono text-normal whitespace-pre-wrap overflow-auto thin-scrollbar text-fg ${kit.content}`}
              >
                {editedContent || content || t("fileManager.fileIsEmpty")}
              </div>
            )}
          </div>
        )}

        {fileTypeInfo.type === "video" && !showLargeFileWarning && (
          <div className="p-6 flex items-center justify-center h-full">
            <div className="w-full max-w-preview-width">
              {(() => {
                const ext = file.name.split(".").pop()?.toLowerCase() || "";
                const mimeType = (() => {
                  switch (ext) {
                    case "mp4":
                      return "video/mp4";
                    case "webm":
                      return "video/webm";
                    case "mkv":
                      return "video/x-matroska";
                    case "avi":
                      return "video/x-msvideo";
                    case "mov":
                      return "video/quicktime";
                    case "wmv":
                      return "video/x-ms-wmv";
                    case "flv":
                      return "video/x-flv";
                    default:
                      return "video/mp4";
                  }
                })();

                const videoUrl = `data:${mimeType};base64,${content}`;

                return (
                  <div className="relative">
                    <video
                      controls
                      className="w-full"
                      style={{
                        maxHeight: "calc(100vh - var(--tmx-menu))",
                        backgroundColor: "var(--tmx-content)",
                      }}
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const video = e.currentTarget;
                        if (
                          onMediaDimensionsChange &&
                          video.videoWidth &&
                          video.videoHeight
                        ) {
                          onMediaDimensionsChange({
                            width: video.videoWidth,
                            height: video.videoHeight,
                          });
                        }
                      }}
                    >
                      <source src={videoUrl} type={mimeType} />
                      <div className="text-center text-fg-dim p-4">
                        <AlertIcon className="w-control h-control mx-auto mb-2" />
                        <p>{t("fileManager.videoUnsupported")}</p>
                        {onDownload && (
                          <Button
                            variant="outline"
                            onClick={onDownload}
                            className="mt-2 flex items-center gap-2 mx-auto"
                          >
                            <DownloadIcon className="w-4 h-4" />
                            {t("fileManager.downloadToPlay")}
                          </Button>
                        )}
                      </div>
                    </video>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {fileTypeInfo.type === "markdown" && !showLargeFileWarning && (
          <div className="h-full flex flex-col">
            <div
              className={`flex-shrink-0 p-2 ${kit.content} ${kit.lineBottom}`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Button
                    variant={markdownEditMode ? "default" : "outline"}
                    size="sm"
                    onClick={() => setMarkdownEditMode(true)}
                  >
                    <PencilIcon className="w-4 h-4 mr-1" />
                    {t("fileManager.edit")}
                  </Button>
                  <Button
                    variant={!markdownEditMode ? "default" : "outline"}
                    size="sm"
                    onClick={() => setMarkdownEditMode(false)}
                  >
                    <EyeIcon className="w-4 h-4 mr-1" />
                    {t("fileManager.preview")}
                  </Button>
                </div>
                <div className="flex items-center gap-2"></div>
              </div>
            </div>

            <div className="flex-1 flex overflow-hidden">
              {markdownEditMode ? (
                <>
                  <div className={`flex-1 ${kit.lineRight}`}>
                    <div className={`h-full p-4 ${kit.content}`}>
                      <textarea
                        value={editedContent}
                        onChange={(e) => handleContentChange(e.target.value)}
                        onFocus={() => setEditorFocused(true)}
                        onBlur={() => setEditorFocused(false)}
                        className="w-full h-full resize-none border-0 bg-transparent text-fg font-mono text-normal focus:outline-none focus:ring-0"
                        placeholder={t("fileManager.startWritingMarkdown")}
                      />
                    </div>
                  </div>

                  <div
                    className={`flex-1 overflow-auto thin-scrollbar ${kit.hoverFill}`}
                  >
                    <div className="p-4">
                      <Suspense
                        fallback={
                          <PreviewFallback
                            label={t("fileManager.loadingPreview")}
                          />
                        }
                      >
                        <MarkdownRenderer
                          compact
                          content={
                            editedContent || t("fileManager.emptyPreview")
                          }
                        />
                      </Suspense>
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 overflow-auto thin-scrollbar p-6">
                  <div className="max-w-preview-width mx-auto">
                    <Suspense
                      fallback={
                        <PreviewFallback
                          label={t("fileManager.loadingPreview")}
                        />
                      }
                    >
                      <MarkdownRenderer content={editedContent} />
                    </Suspense>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {fileTypeInfo.type === "pdf" && !showLargeFileWarning && (
          <Suspense
            fallback={<PreviewFallback label={t("fileManager.loadingPdf")} />}
          >
            <PdfPreview
              content={content}
              onDownload={onDownload}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </Suspense>
        )}

        {fileTypeInfo.type === "audio" && !showLargeFileWarning && (
          <Suspense
            fallback={<PreviewFallback label={t("fileManager.loadingAudio")} />}
          >
            <AudioPreview
              file={file}
              content={content}
              color={fileTypeInfo.color}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </Suspense>
        )}

        {fileTypeInfo.type === "unknown" &&
          !shouldShowAsText &&
          !showLargeFileWarning && (
            <div className="h-full flex items-center justify-center">
              <div className="text-center text-fg-dim">
                <AlertIcon className="size-preview-icon mx-auto mb-4 text-fg-dim" />
                <h3 className="text-large font-strong mb-2">
                  {t("fileManager.cannotPreviewType")}
                </h3>
                <p className="text-normal mb-4">
                  {t("fileManager.cannotPreviewTypeHint")}
                </p>
                {onDownload && (
                  <Button
                    variant="outline"
                    onClick={onDownload}
                    className="flex items-center gap-2 mx-auto"
                  >
                    <DownloadIcon className="w-4 h-4" />
                    {t("fileManager.downloadFile")}
                  </Button>
                )}
              </div>
            </div>
          )}
      </div>

      <div
        className={`flex-shrink-0 px-4 py-2 text-small text-fg-dim ${kit.hoverFill} ${kit.lineTop}`}
      >
        <div className="flex justify-between items-center">
          <span>{file.path}</span>
          {hasChanges && (
            <span className="text-warn font-strong">
              ● {t("common.unsavedChanges")}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

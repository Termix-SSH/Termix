import { useTranslation } from "@/app-api";
import { LoadingState } from "@/components/loading-state";
import { Pane } from "@/components/pane";
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  loadAudioPreview,
  loadCodeEditor,
  loadImagePreview,
  loadPdfPreview,
} from "../file-preview-preload";
import { shortcutKey } from "../lib/shortcut-key";
import type { CodeEditorHandle } from "@/components/code-editor";
import { kit } from "@/components/kit-looks";
import type { FileViewerProps } from "./file-viewer-types";
import { getFileType } from "./file-kind";
import {
  LargeFileWarning,
  MarkdownView,
  NoPreview,
  PreviewFallback,
  TextAtLine,
  VideoPreview,
} from "./file-viewer-parts";
import { FileViewerShortcuts } from "./FileViewerShortcuts";
import {
  FileViewerToolbar,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
} from "./FileViewerToolbar";

/** An unknown file above this asks before it opens as text. */
const WARNING_SIZE = 50 * 1024 * 1024;

const ArchivePreview = lazy(() => import("./ArchivePreview"));
const CodeEditor = lazy(loadCodeEditor);
const ImagePreview = lazy(loadImagePreview);
const PdfPreview = lazy(loadPdfPreview);
const AudioPreview = lazy(loadAudioPreview);

export function FileViewer({
  file,
  content = "",
  savedContent = "",
  isLoading = false,
  isSaving = false,
  isEditable = false,
  resetKey,
  loadError,
  line,
  lineNonce,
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
  const [warningClosed, setWarningClosed] = useState(false);
  const [forceShowAsText, setForceShowAsText] = useState(false);
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [editorFocused, setEditorFocused] = useState(false);
  const [markdownEditMode, setMarkdownEditMode] = useState(false);
  const [editorFontSize, setEditorFontSize] = useState<number>(() => {
    const stored = localStorage.getItem("fileManagerEditorFontSize");
    return stored ? parseInt(stored, 10) : 14;
  });
  const editorRef = useRef<CodeEditorHandle | null>(null);

  const changeFontSize = (step: number) => {
    const next = Math.min(
      MAX_FONT_SIZE,
      Math.max(MIN_FONT_SIZE, editorFontSize + step),
    );
    localStorage.setItem("fileManagerEditorFontSize", String(next));
    setEditorFontSize(next);
  };

  const fileTypeInfo = getFileType(file.name);

  // A line number means the source, not rendered Markdown.
  const rendered = fileTypeInfo.type === "markdown" && line === undefined;

  const shouldShowAsText =
    (fileTypeInfo.type === "markdown" && !rendered) ||
    fileTypeInfo.type === "text" ||
    fileTypeInfo.type === "code" ||
    (fileTypeInfo.type === "unknown" &&
      (forceShowAsText || !file.size || file.size <= WARNING_SIZE));

  const isLargeFile = file.size && file.size > WARNING_SIZE;
  const showLargeFileWarning =
    fileTypeInfo.type === "unknown" &&
    !!isLargeFile &&
    !forceShowAsText &&
    !warningClosed;
  const hasChanges = content !== savedContent;

  useEffect(() => {
    setEditedContent(content);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another file or a reset may replace what is being edited
  }, [file.name, file.path, resetKey]);

  const handleContentChange = (newContent: string) => {
    setEditedContent(newContent);
    onContentChange?.(newContent);
  };

  const handleSave = useCallback(() => {
    if (isSaving) return;
    onSave?.(editedContent);
  }, [isSaving, onSave, editedContent]);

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

  const textView = () => (
    <div className="h-full flex flex-col">
      {isEditable ? (
        <Suspense
          fallback={<PreviewFallback label={t("fileManager.loadingEditor")} />}
        >
          <CodeEditor
            ref={editorRef}
            fileName={file.name}
            filePath={file.path}
            value={editedContent}
            onChange={handleContentChange}
            onFocus={() => setEditorFocused(true)}
            onBlur={() => setEditorFocused(false)}
            placeholder={t("fileManager.startTyping")}
            fontSize={editorFontSize}
            line={line}
            lineNonce={lineNonce}
          />
        </Suspense>
      ) : (
        <div
          dir="ltr"
          className={`h-full p-4 font-mono text-normal whitespace-pre-wrap overflow-auto thin-scrollbar text-fg ${kit.content}`}
        >
          <TextAtLine
            key={lineNonce}
            text={editedContent || content || t("fileManager.fileIsEmpty")}
            line={line}
          />
        </div>
      )}
    </div>
  );

  /** The body for this kind of file. */
  const preview = () => {
    if (shouldShowAsText) return textView();
    if (rendered) {
      return (
        <MarkdownView
          text={editedContent}
          editing={markdownEditMode}
          onEditing={setMarkdownEditMode}
          onChange={handleContentChange}
          onFocusChange={setEditorFocused}
        />
      );
    }
    switch (fileTypeInfo.type) {
      case "archive":
        return (
          <Suspense fallback={<LoadingState />}>
            <ArchivePreview content={content} />
          </Suspense>
        );
      case "image":
        return (
          <Suspense
            fallback={<PreviewFallback label={t("fileManager.loadingImage")} />}
          >
            <ImagePreview
              key={file.path}
              content={content}
              fileName={file.name}
              onDownload={onDownload}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </Suspense>
        );
      case "video":
        return (
          <div className="p-6 flex items-center justify-center h-full">
            <VideoPreview
              file={file}
              content={content}
              onDownload={onDownload}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </div>
        );
      case "pdf":
        return (
          <Suspense
            fallback={<PreviewFallback label={t("fileManager.loadingPdf")} />}
          >
            <PdfPreview
              content={content}
              onDownload={onDownload}
              onMediaDimensionsChange={onMediaDimensionsChange}
            />
          </Suspense>
        );
      case "audio":
        return (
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
        );
      case "unknown":
        return <NoPreview onDownload={onDownload} />;
      default:
        return null;
    }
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
      <FileViewerToolbar
        icon={fileTypeInfo.icon}
        file={file}
        hasChanges={hasChanges}
        isSaving={isSaving}
        isEditable={isEditable}
        encodingControl={encodingControl}
        editorTools={{
          fontSize: editorFontSize,
          onFontSize: changeFontSize,
          onSearch: () => editorRef.current?.openSearchPanel(),
          onShortcuts: () => setShowKeyboardShortcuts(!showKeyboardShortcuts),
        }}
        onRevert={onRevert}
        onSave={handleSave}
        onDownload={onDownload}
        onOpenExternal={onOpenExternal}
        onChooseExternalEditor={onChooseExternalEditor}
      />

      {showKeyboardShortcuts && isEditable && (
        <FileViewerShortcuts onClose={() => setShowKeyboardShortcuts(false)} />
      )}

      <Pane edge="top" className="flex-1 overflow-hidden">
        {loadError ? (
          <p className="p-4 text-fg-dim">{loadError}</p>
        ) : showLargeFileWarning ? (
          <LargeFileWarning
            size={file.size}
            onOpenAsText={() => setForceShowAsText(true)}
            onDownload={onDownload}
            onCancel={() => setWarningClosed(true)}
          />
        ) : (
          preview()
        )}
      </Pane>
    </div>
  );
}

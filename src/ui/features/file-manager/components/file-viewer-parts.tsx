import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import {
  AlertIcon,
  DownloadIcon,
  EyeIcon,
  FileIcon,
  PencilIcon,
} from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { Suspense, lazy, useEffect, useRef } from "react";
import { formatPreviewSize } from "../file-manager-utils";
import { loadMarkdownRenderer } from "../file-preview-preload";
import type { FileViewerProps } from "./file-viewer-types";

const MarkdownRenderer = lazy(loadMarkdownRenderer);

export function PreviewFallback({ label }: { label: string }) {
  return (
    <div className="h-full flex items-center justify-center">
      <LoadingState label={label} />
    </div>
  );
}

/** Read-only text with one line marked and brought into view. */
export function TextAtLine({ text, line }: { text: string; line?: number }) {
  const mark = useRef<HTMLElement>(null);
  const lines = line ? text.split("\n") : null;
  const found = !!lines && !!line && line <= lines.length;
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, [found]);
  if (!lines || !line || !found) return text;
  return (
    <>
      {lines.slice(0, line - 1).join("\n")}
      {line > 1 && "\n"}
      <mark ref={mark} className={`${kit.selected} text-selected-fg`}>
        {lines[line - 1]}
      </mark>
      {line < lines.length && "\n"}
      {lines.slice(line).join("\n")}
    </>
  );
}

const VIDEO_TYPES: Record<string, string> = {
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mov: "video/quicktime",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
};

export function VideoPreview({
  file,
  content,
  onDownload,
  onMediaDimensionsChange,
}: Pick<
  FileViewerProps,
  "file" | "content" | "onDownload" | "onMediaDimensionsChange"
>) {
  const { t } = useTranslation();
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const mimeType = VIDEO_TYPES[ext] ?? "video/mp4";
  return (
    <div className="w-full max-w-preview-width">
      <div className="relative">
        <video
          controls
          className="w-full"
          style={{
            maxHeight: "calc(100vh - var(--tmx-menu))",
            backgroundColor: "var(--tmx-content)",
          }}
          preload="metadata"
          onLoadedMetadata={({ currentTarget: video }) => {
            if (video.videoWidth && video.videoHeight) {
              onMediaDimensionsChange?.({
                width: video.videoWidth,
                height: video.videoHeight,
              });
            }
          }}
        >
          <source src={`data:${mimeType};base64,${content}`} type={mimeType} />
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
    </div>
  );
}

/** Asked before a big file of an unknown type is read as text. */
export function LargeFileWarning({
  size,
  onOpenAsText,
  onDownload,
  onCancel,
}: {
  size?: number;
  onOpenAsText: () => void;
  onDownload?: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className={`h-full flex items-center justify-center ${kit.content}`}>
      <div
        className={`rounded-card p-6 max-w-dialog mx-4 ${kit.content} ${kit.errorBox}`}
      >
        <div className="flex items-start gap-3 mb-4">
          <AlertIcon className="w-6 h-6 text-error flex-shrink-0 mt-0" />
          <div>
            <h3 className="font-strong text-fg mb-2">
              {t("fileManager.largeFileWarning")}
            </h3>
            <p className="text-normal text-fg-dim mb-3">
              {t("fileManager.largeFileWarningDesc", {
                size: formatPreviewSize(size, t),
              })}
            </p>
            <p className="text-normal text-fg-dim mb-4">
              {t("fileManager.confirmOpenAsText")}
            </p>
          </div>
        </div>

        <div className="flex gap-3">
          <Button
            variant="outline"
            size="sm"
            onClick={onOpenAsText}
            className="flex items-center gap-2"
          >
            <FileIcon className="w-4 h-4" />
            {t("fileManager.openAsText")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={onDownload}
            className="flex items-center gap-2"
          >
            <DownloadIcon className="w-4 h-4" />
            {t("fileManager.downloadInstead")}
          </Button>
          <Button variant="outline" size="sm" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function NoPreview({ onDownload }: { onDownload?: () => void }) {
  const { t } = useTranslation();
  return (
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
  );
}

function RenderedMarkdown(props: { content: string; compact?: boolean }) {
  const { t } = useTranslation();
  return (
    <Suspense
      fallback={<PreviewFallback label={t("fileManager.loadingPreview")} />}
    >
      <MarkdownRenderer {...props} />
    </Suspense>
  );
}

/** Markdown as a page, or its source beside what it looks like. */
export function MarkdownView({
  text,
  editing,
  onEditing,
  onChange,
  onFocusChange,
}: {
  text: string;
  editing: boolean;
  onEditing: (editing: boolean) => void;
  onChange: (text: string) => void;
  onFocusChange: (focused: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="h-full flex flex-col">
      <div className={`flex-shrink-0 p-2 ${kit.content} ${kit.lineBottom}`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Button
              variant={editing ? "default" : "outline"}
              size="sm"
              onClick={() => onEditing(true)}
            >
              <PencilIcon className="w-4 h-4 me-1" />
              {t("fileManager.edit")}
            </Button>
            <Button
              variant={!editing ? "default" : "outline"}
              size="sm"
              onClick={() => onEditing(false)}
            >
              <EyeIcon className="w-4 h-4 me-1" />
              {t("fileManager.preview")}
            </Button>
          </div>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {editing ? (
          <>
            <div className={`flex-1 ${kit.lineEnd}`}>
              <div className={`h-full p-4 ${kit.content}`}>
                <textarea
                  aria-label={t("fileManager.startWritingMarkdown")}
                  value={text}
                  onChange={(e) => onChange(e.target.value)}
                  onFocus={() => onFocusChange(true)}
                  onBlur={() => onFocusChange(false)}
                  className="w-full h-full resize-none border-0 bg-transparent text-fg font-mono text-normal focus:outline-none focus:ring-0"
                  placeholder={t("fileManager.startWritingMarkdown")}
                />
              </div>
            </div>
            <div
              className={`flex-1 overflow-auto thin-scrollbar ${kit.hoverFill}`}
            >
              <div className="p-4">
                <RenderedMarkdown
                  compact
                  content={text || t("fileManager.emptyPreview")}
                />
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-auto thin-scrollbar p-6">
            <div className="max-w-preview-width mx-auto">
              <RenderedMarkdown content={text} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

import { useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { AlertIcon, DownloadIcon } from "@/components/icons";
import { Button } from "@/components/button";
import { LoadingState } from "@/components/loading-state";
import { useTranslation } from "@/app-api";

import { kit } from "@/components/kit-looks";
interface ImagePreviewProps {
  content: string;
  fileName: string;
  onDownload?: () => void;
  onMediaDimensionsChange?: (dimensions: {
    width: number;
    height: number;
  }) => void;
}

interface Zoom {
  width: number;
  /** The point to look at, from 0 to 1. */
  x: number;
  y: number;
}

function getImageDataUrl(content: string, fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() || "";

  const mimeTypes: Record<string, string> = {
    svg: "image/svg+xml",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    ico: "image/x-icon",
    tiff: "image/tiff",
    tif: "image/tiff",
  };

  const mimeType = mimeTypes[ext] || "image/png";
  return `data:${mimeType};base64,${content}`;
}

export function ImagePreview({
  content,
  fileName,
  onDownload,
  onMediaDimensionsChange,
}: ImagePreviewProps) {
  const { t } = useTranslation();
  const [imageLoadError, setImageLoadError] = useState(false);
  const [imageLoading, setImageLoading] = useState(true);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const pane = useRef<HTMLDivElement>(null);
  const imageUrl = getImageDataUrl(content, fileName);

  // Keeps the clicked point where it was, as far as the pane can scroll.
  useLayoutEffect(() => {
    const view = pane.current;
    if (!view || !zoom) return;
    view.scrollLeft = view.scrollWidth * zoom.x - view.clientWidth / 2;
    view.scrollTop = view.scrollHeight * zoom.y - view.clientHeight / 2;
  }, [zoom]);

  const toggleZoom = (event: MouseEvent<HTMLButtonElement>) => {
    const image = event.currentTarget.querySelector("img");
    if (zoom || !image) {
      setZoom(null);
      return;
    }
    const box = image.getBoundingClientRect();
    // A key press has no position, so it zooms on the middle.
    const byKey = event.detail === 0;
    setZoom({
      width: Math.max(image.naturalWidth, box.width * 2),
      x: byKey ? 0.5 : (event.clientX - box.left) / box.width,
      y: byKey ? 0.5 : (event.clientY - box.top) / box.height,
    });
  };

  return (
    <div
      ref={pane}
      // Panning counts from the left.
      dir="ltr"
      className={`h-full relative flex p-6 ${zoom ? "overflow-auto" : "items-center justify-center overflow-hidden"}`}
    >
      {imageLoadError ? (
        <div className="text-center text-fg-dim">
          <AlertIcon className="size-preview-icon mx-auto mb-4 text-fg-dim" />
          <h3 className="text-large font-strong mb-2">
            {t("fileManager.imageLoadError")}
          </h3>
          <p className="text-normal mb-4">{fileName}</p>
          {onDownload && (
            <Button
              variant="outline"
              onClick={onDownload}
              className="flex items-center gap-2 mx-auto"
            >
              <DownloadIcon className="w-4 h-4" />
              {t("fileManager.download")}
            </Button>
          )}
        </div>
      ) : (
        <button
          type="button"
          aria-label={t(zoom ? "fileManager.zoomOut" : "fileManager.zoomIn")}
          title={t(zoom ? "fileManager.zoomOut" : "fileManager.zoomIn")}
          className={
            zoom
              ? "m-auto shrink-0 cursor-zoom-out"
              : "flex h-full max-w-full items-center justify-center cursor-zoom-in"
          }
          onClick={toggleZoom}
        >
          <img
            src={imageUrl}
            alt={fileName}
            className={
              zoom ? "max-w-none" : "max-w-full max-h-full object-contain"
            }
            style={zoom ? { width: zoom.width } : undefined}
            onLoad={(e) => {
              setImageLoading(false);
              setImageLoadError(false);

              const img = e.currentTarget;
              if (
                onMediaDimensionsChange &&
                img.naturalWidth &&
                img.naturalHeight
              ) {
                onMediaDimensionsChange({
                  width: img.naturalWidth,
                  height: img.naturalHeight,
                });
              }
            }}
            onError={() => {
              setImageLoading(false);
              setImageLoadError(true);
            }}
          />
        </button>
      )}

      {imageLoading && !imageLoadError && (
        <div
          className={`absolute inset-0 flex items-center justify-center ${kit.hoverFill}`}
        >
          <LoadingState label={t("fileManager.loadingImage")} />
        </div>
      )}
    </div>
  );
}

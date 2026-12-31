import { useEffect, useState } from "react";
import { getFileIcon } from "./file-icons";
import type { FileItem } from "./host-types";
import type { ThumbnailSource } from "./use-thumbnails";
import {
  cachedThumbnail,
  canThumbnail,
  loadThumbnail,
  queueThumbnail,
  THUMBNAIL_SETTLE_MS,
  thumbnailKey,
} from "./lib/thumbnails";

function useOnScreen() {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) =>
      setOnScreen(entries[entries.length - 1].isIntersecting),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, onScreen] as const;
}

function Thumbnail({
  file,
  source,
  compact,
}: {
  file: FileItem;
  source: ThumbnailSource;
  compact: boolean;
}) {
  const { sessionId, hostKey, paused } = source;
  const key = thumbnailKey(hostKey, file);
  const [ref, onScreen] = useOnScreen();
  const [loadedUrl, setLoadedUrl] = useState<{
    key: string;
    url: string | null;
  }>();
  const url =
    cachedThumbnail(key) ??
    (loadedUrl?.key === key ? loadedUrl.url : undefined);

  useEffect(() => {
    if (!onScreen || paused || cachedThumbnail(key) !== undefined) return;
    let cancel: (() => void) | undefined;
    const timer = setTimeout(() => {
      cancel = queueThumbnail(async (signal) => {
        const url = await loadThumbnail(sessionId, file.path, key, signal);
        if (!signal.aborted) setLoadedUrl({ key, url });
      });
    }, THUMBNAIL_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      cancel?.();
    };
  }, [onScreen, paused, key, sessionId, file.path]);

  return (
    <span ref={ref} className="flex justify-center">
      {url ? (
        <img
          src={url}
          alt=""
          draggable={false}
          className={`${compact ? "size-6" : "size-control"} rounded-control object-cover`}
        />
      ) : (
        getFileIcon(file, "grid", compact)
      )}
    </span>
  );
}

/** A grid cell's picture: the thumbnail where there can be one, else the icon. */
export function GridFileIcon({
  file,
  compact,
  thumbnails,
}: {
  file: FileItem;
  compact: boolean;
  thumbnails?: ThumbnailSource;
}) {
  return thumbnails && canThumbnail(file) ? (
    <Thumbnail file={file} source={thumbnails} compact={compact} />
  ) : (
    getFileIcon(file, "grid", compact)
  );
}

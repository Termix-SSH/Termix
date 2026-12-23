import { useCallback, useRef, useState } from "react";
import type React from "react";
import {
  getFileDropDisposition,
  hasDraggedFiles,
} from "./guacamole-file-drop.ts";
import { readTransfer, type LocalPaste } from "./local-paste.ts";

/**
 * Files dragged onto the display upload to the session's drive. Without one
 * they go on its clipboard, when it takes them.
 */
export function useFileDrop(
  allowUpload: boolean,
  onDropFiles: ((files: File[]) => void) | undefined,
  onDropUnavailable: (() => void) | undefined,
  onOffer: ((dropped: LocalPaste) => void) | null,
) {
  const canDropFiles = allowUpload && onDropFiles != null;
  const takesFiles = canDropFiles || onOffer !== null;
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  // Nested elements fire dragleave as the pointer crosses them, so track depth
  // rather than clearing the highlight on the first leave.
  const dragDepthRef = useRef(0);

  const handleDragEnter = useCallback(
    (event: React.DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      if (!takesFiles) return;
      dragDepthRef.current += 1;
      setIsDraggingFiles(true);
    },
    [takesFiles],
  );

  const handleDragLeave = useCallback(() => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDraggingFiles(false);
  }, []);

  const handleDrop = useCallback(
    (event: React.DragEvent) => {
      if (!hasDraggedFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);

      const files = Array.from(event.dataTransfer.files);
      const disposition = getFileDropDisposition(
        event.dataTransfer.types,
        files.length,
        canDropFiles,
      );
      if (disposition === "upload") onDropFiles?.(files);
      if (disposition === "reject") {
        if (onOffer) onOffer(readTransfer(event.dataTransfer, true));
        else onDropUnavailable?.();
      }
    },
    [canDropFiles, onDropFiles, onDropUnavailable, onOffer],
  );

  return {
    takesFiles,
    isDraggingFiles,
    handleDragEnter,
    handleDragLeave,
    handleDrop,
  };
}

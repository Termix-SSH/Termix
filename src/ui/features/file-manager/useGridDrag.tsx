import React, { useCallback, useEffect } from "react";
import type { FileManagerGridProps } from "./file-grid-parts";
import type { FileItem } from "./host-types";
import {
  beginRemoteFilesDrag,
  isLocalFilesDrag,
  isRemoteFilesDrag,
  parseLocalFilesDragPayload,
} from "./local-transfer-utils.ts";
import type { useGridLayout } from "./useGridLayout";
let activeDrag: {
  source: HTMLElement;
  sessionId: string;
  files: FileItem[];
} | null = null;

export function useGridDrag(
  props: FileManagerGridProps,
  layout: ReturnType<typeof useGridLayout>,
) {
  const { dragState, setDragState } = layout;
  const {
    selectedFiles,
    onUpload,
    onUploadItems,
    onLocalFilesDrop,
    onFileDrop,
    onFileDiff,
    onSystemDragEnd,
    onSystemPrefetch,
    onSystemDragStart,
  } = props;

  useEffect(() => {
    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (dragState.type === "internal" && dragState.files.length > 0) {
        setDragState((prev) => ({
          ...prev,
          mousePosition: { x: e.clientX, y: e.clientY },
        }));
      }
    };

    if (dragState.type === "internal" && dragState.files.length > 0) {
      document.addEventListener("mousemove", handleGlobalMouseMove);
      return () =>
        document.removeEventListener("mousemove", handleGlobalMouseMove);
    }
  }, [dragState.type, dragState.files.length, setDragState]);

  const handleFileDragStart = (e: React.DragEvent, file: FileItem) => {
    const filesToDrag = selectedFiles.includes(file) ? selectedFiles : [file];

    // Electron only honours startDrag when the HTML5 drag is cancelled.
    if (onSystemDragStart?.(filesToDrag) === true) {
      e.preventDefault();
      return;
    }

    setDragState({
      type: "internal",
      files: filesToDrag,
      draggedFiles: filesToDrag,
      counter: 0,
      mousePosition: { x: e.clientX, y: e.clientY },
    });

    if (props.sessionId && layout.gridRef.current)
      activeDrag = {
        source: layout.gridRef.current,
        sessionId: props.sessionId,
        files: filesToDrag,
      };
    beginRemoteFilesDrag(
      e.dataTransfer,
      filesToDrag.map((f) => f.path),
    );
  };

  const prefetchFor = (file: FileItem) => {
    if (!onSystemPrefetch) return;
    onSystemPrefetch(selectedFiles.includes(file) ? selectedFiles : [file]);
  };

  const handleFileDragOver = (e: React.DragEvent, targetFile: FileItem) => {
    e.preventDefault();
    e.stopPropagation();

    if (
      dragState.type === "internal" &&
      !dragState.files.some((f) => f.path === targetFile.path)
    ) {
      setDragState((prev) => ({ ...prev, target: targetFile }));
      e.dataTransfer.dropEffect = "move";
    } else if (isLocalFilesDrag(e.dataTransfer)) {
      e.dataTransfer.dropEffect = "copy";
      const nextTarget =
        targetFile.type === "directory" ? targetFile : undefined;
      if (
        dragState.type !== "local" ||
        dragState.target?.path !== nextTarget?.path
      ) {
        setDragState((prev) => ({
          ...prev,
          type: "local",
          target: nextTarget,
        }));
      }
    }
  };

  const handleFileDragLeave = (e: React.DragEvent, targetFile: FileItem) => {
    e.preventDefault();
    e.stopPropagation();

    if (dragState.target?.path === targetFile.path) {
      setDragState((prev) => ({ ...prev, target: undefined }));
    }
  };

  function dropFromPane(e: React.DragEvent, target?: FileItem) {
    if (
      !activeDrag ||
      activeDrag.source === layout.gridRef.current ||
      !props.onPaneDrop ||
      !isRemoteFilesDrag(e.dataTransfer)
    )
      return false;
    e.preventDefault();
    e.stopPropagation();
    props.onPaneDrop(
      activeDrag.sessionId,
      activeDrag.files,
      target?.type === "directory" ? target : undefined,
    );
    activeDrag = null;
    setDragState({ type: "none", files: [], counter: 0 });
    return true;
  }

  const handleFileDrop = (e: React.DragEvent, targetFile: FileItem) => {
    if (dropFromPane(e, targetFile)) return;
    // OS drops belong to the pane's upload handler, even over an existing row.
    if (dragState.type !== "internal" && !isLocalFilesDrag(e.dataTransfer))
      return;
    e.preventDefault();
    e.stopPropagation();

    if (isLocalFilesDrag(e.dataTransfer)) {
      const localPaths = parseLocalFilesDragPayload(
        e.dataTransfer.getData("text/plain"),
      );
      setDragState({ type: "none", files: [], counter: 0 });
      if (localPaths) {
        onLocalFilesDrop?.(
          localPaths,
          targetFile.type === "directory" ? targetFile : undefined,
        );
      }
      return;
    }

    if (dragState.type !== "internal" || dragState.files.length === 0) {
      setDragState((prev) => ({ ...prev, target: undefined }));
      return;
    }

    const isDroppingOnSelf = dragState.files.some(
      (f) => f.path === targetFile.path,
    );
    if (isDroppingOnSelf) {
      setDragState({ type: "none", files: [], counter: 0 });
      return;
    }

    if (targetFile.type === "directory") {
      onFileDrop?.(dragState.files, targetFile);
    } else if (
      targetFile.type === "file" &&
      dragState.files.length === 1 &&
      dragState.files[0].type === "file"
    ) {
      onFileDiff?.(dragState.files[0], targetFile);
    }

    setDragState({ type: "none", files: [], counter: 0 });
  };

  const handleFileDragEnd = (e: React.DragEvent) => {
    activeDrag = null;
    const draggedFiles = dragState.draggedFiles || [];
    setDragState({ type: "none", files: [], counter: 0 });

    onSystemDragEnd?.(e.nativeEvent, draggedFiles);
  };

  const handleDragEnter = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const isInternalDrag = dragState.type === "internal";

      if (!isInternalDrag) {
        const nextType = isLocalFilesDrag(e.dataTransfer)
          ? "local"
          : "external";
        setDragState((prev) => ({
          ...prev,
          type: nextType,
          counter: prev.counter + 1,
        }));
      }
    },
    [dragState.type, setDragState],
  );

  // A cancelled drag (Escape, drop elsewhere) can skip dragleave and leave the overlay up.
  const outsideDragActive =
    dragState.type === "external" || dragState.type === "local";
  useEffect(() => {
    if (!outsideDragActive) return;
    const reset = () => setDragState({ type: "none", files: [], counter: 0 });
    let idle = setTimeout(reset, 1500);
    const alive = () => {
      clearTimeout(idle);
      idle = setTimeout(reset, 1500);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") reset();
    };
    window.addEventListener("dragover", alive, true);
    window.addEventListener("dragend", reset, true);
    window.addEventListener("drop", reset, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(idle);
      window.removeEventListener("dragover", alive, true);
      window.removeEventListener("dragend", reset, true);
      window.removeEventListener("drop", reset, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [outsideDragActive, setDragState]);

  const handleDragLeave = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const isInternalDrag = dragState.type === "internal";

      if (
        !isInternalDrag &&
        (dragState.type === "external" || dragState.type === "local")
      ) {
        setDragState((prev) => {
          const newCounter = prev.counter - 1;
          return {
            ...prev,
            counter: newCounter,
            type: newCounter <= 0 ? "none" : prev.type,
            target: newCounter <= 0 ? undefined : prev.target,
          };
        });
      }
    },
    [dragState.type, setDragState],
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const isInternalDrag = dragState.type === "internal";

      if (isInternalDrag) {
        setDragState((prev) => ({
          ...prev,
          mousePosition: { x: e.clientX, y: e.clientY },
        }));
        e.dataTransfer.dropEffect = "move";
      } else {
        e.dataTransfer.dropEffect = "copy";
      }
    },
    [dragState.type, setDragState],
  );

  const handleWheel = useCallback((e: React.WheelEvent) => {
    e.stopPropagation();
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (dragState.type === "internal") {
        setDragState({ type: "none", files: [], counter: 0 });
        return;
      }

      if (dropFromPane(e)) return;
      // Read everything off dataTransfer before any setState: the browser
      // clears it once the handler unwinds and a state flush can get there
      // first.
      const localPaths = isLocalFilesDrag(e.dataTransfer)
        ? parseLocalFilesDragPayload(e.dataTransfer.getData("text/plain"))
        : null;
      const files = e.dataTransfer.files;
      const entries: FileSystemEntry[] = [];
      if (onUploadItems && e.dataTransfer.items?.length > 0) {
        for (const item of Array.from(e.dataTransfer.items)) {
          const entry = item.webkitGetAsEntry?.();
          if (entry) entries.push(entry);
        }
      }

      setDragState({ type: "none", files: [], counter: 0 });

      if (localPaths) {
        onLocalFilesDrop?.(localPaths);
        return;
      }
      if (onUploadItems && entries.some((entry) => entry.isDirectory)) {
        onUploadItems(entries);
        return;
      }
      if (onUpload && files.length > 0) {
        onUpload(files);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dropFromPane reads only refs, state setters and props.onPaneDrop
    [
      onUpload,
      onUploadItems,
      onLocalFilesDrop,
      dragState,
      setDragState,
      props.onPaneDrop,
    ],
  );
  return {
    handleFileDragOver,
    handleFileDragLeave,
    handleFileDrop,
    handleDragEnter,
    handleDragLeave,
    handleDragOver,
    handleDrop,
    handleWheel,
    prefetchFor,
    handleFileDragStart,
    handleFileDragEnd,
  };
}

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { FileManagerGridProps } from "./file-grid-parts";
import type { FileItem } from "./host-types";
import type { useGridLayout } from "./useGridLayout";
export function useGridSelection(
  props: FileManagerGridProps,
  layout: ReturnType<typeof useGridLayout>,
) {
  const {
    files,
    selectedFiles,
    onFileOpen,
    onFileIntent,
    onSelectionChange,
    createIntent,
  } = props;
  const { gridRef, clickingFileRef, selectedPaths } = layout;

  const [isSelecting, setIsSelecting] = useState(false);
  const [selectionStart, setSelectionStart] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [selectionRect, setSelectionRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [justFinishedSelecting, setJustFinishedSelecting] = useState(false);
  const finishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishSelecting = useCallback(() => {
    setJustFinishedSelecting(true);
    if (finishTimer.current) clearTimeout(finishTimer.current);
    finishTimer.current = setTimeout(() => {
      finishTimer.current = null;
      setJustFinishedSelecting(false);
    }, 50);
  }, []);
  useEffect(
    () => () => {
      if (finishTimer.current) clearTimeout(finishTimer.current);
    },
    [],
  );

  const handleMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if (createIntent) {
        const target = e.target as HTMLElement;
        if (target.tagName !== "INPUT") {
          e.preventDefault();
        }
        return;
      }
      if (e.target === e.currentTarget && e.button === 0) {
        e.preventDefault();
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        const startX = e.clientX - rect.left;
        const startY = e.clientY - rect.top;

        setIsSelecting(true);
        setSelectionStart({ x: startX, y: startY });
        setSelectionRect({ x: startX, y: startY, width: 0, height: 0 });

        setJustFinishedSelecting(false);
      }
    },
    [createIntent],
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (isSelecting && selectionStart && gridRef.current) {
        const rect = gridRef.current.getBoundingClientRect();
        const currentX = e.clientX - rect.left;
        const currentY = e.clientY - rect.top;

        const x = Math.min(selectionStart.x, currentX);
        const y = Math.min(selectionStart.y, currentY);
        const width = Math.abs(currentX - selectionStart.x);
        const height = Math.abs(currentY - selectionStart.y);

        setSelectionRect({ x, y, width, height });

        // The box stays inside what is on screen, and those rows are all in
        // the page, so what they cover is what gets picked.
        const covered = new Set<string | null>();
        gridRef.current.querySelectorAll("[data-file-path]").forEach((item) => {
          const at = item.getBoundingClientRect();
          if (
            at.right - rect.left > x &&
            at.left - rect.left < x + width &&
            at.bottom - rect.top > y &&
            at.top - rect.top < y + height
          )
            covered.add(item.getAttribute("data-file-path"));
        });
        onSelectionChange(files.filter((file) => covered.has(file.path)));
      }
    },
    [isSelecting, selectionStart, files, onSelectionChange, gridRef],
  );

  const handleMouseUp = useCallback(
    (e: React.MouseEvent) => {
      if (isSelecting) {
        setIsSelecting(false);
        setSelectionStart(null);
        setSelectionRect(null);

        const startPos = selectionStart;
        if (startPos) {
          const rect = gridRef.current?.getBoundingClientRect();
          if (rect) {
            const endX = e.clientX - rect.left;
            const endY = e.clientY - rect.top;
            const distance = Math.sqrt(
              Math.pow(endX - startPos.x, 2) + Math.pow(endY - startPos.y, 2),
            );

            if (distance > 5) {
              finishSelecting();
            } else {
              setJustFinishedSelecting(false);
            }
          }
        }
      }
    },
    [isSelecting, selectionStart, finishSelecting, gridRef],
  );

  useEffect(() => {
    const handleGlobalMouseUp = () => {
      if (isSelecting) {
        setIsSelecting(false);
        setSelectionStart(null);
        setSelectionRect(null);

        finishSelecting();
      }
    };

    const handleGlobalMouseMove = (e: MouseEvent) => {
      if (isSelecting && selectionStart && gridRef.current) {
        const rect = gridRef.current.getBoundingClientRect();
        const currentX = e.clientX - rect.left;
        const currentY = e.clientY - rect.top;

        const x = Math.min(selectionStart.x, currentX);
        const y = Math.min(selectionStart.y, currentY);
        const width = Math.abs(currentX - selectionStart.x);
        const height = Math.abs(currentY - selectionStart.y);

        setSelectionRect({ x, y, width, height });
      }
    };

    if (isSelecting) {
      document.addEventListener("mouseup", handleGlobalMouseUp);
      document.addEventListener("mousemove", handleGlobalMouseMove);

      return () => {
        document.removeEventListener("mouseup", handleGlobalMouseUp);
        document.removeEventListener("mousemove", handleGlobalMouseMove);
      };
    }
  }, [isSelecting, selectionStart, finishSelecting, gridRef]);

  const held = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef({ x: 0, y: 0 });
  function stopHold() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }
  useEffect(() => stopHold, [files]);
  const touchSelection = {
    onPointerDown(e: React.PointerEvent) {
      stopHold();
      held.current = false;
      if (e.pointerType !== "touch") return;
      const path = (e.target as HTMLElement).closest<HTMLElement>(
        "[data-file-path]",
      )?.dataset.filePath;
      const file = files.find((f) => f.path === path);
      if (!file) return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        held.current = true;
        onSelectionChange(
          selectedPaths.has(file.path)
            ? selectedFiles.filter((f) => f.path !== file.path)
            : [...selectedFiles, file],
        );
      }, 450);
    },
    onPointerMove(e: React.PointerEvent) {
      if (
        Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 8
      )
        stopHold();
    },
    onPointerUp: stopHold,
    onPointerCancel: stopHold,
    onContextMenuCapture(e: React.MouseEvent) {
      if (held.current || timer.current !== null) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
  const handleFileClick = (file: FileItem, event: React.MouseEvent) => {
    event.stopPropagation();

    if (held.current) {
      held.current = false;
      return;
    }
    onFileIntent?.(file);

    if (gridRef.current && !createIntent) {
      clickingFileRef.current = true;
      gridRef.current.focus();
      clickingFileRef.current = false;
    }

    if (event.detail === 2) {
      onFileOpen(file);
    } else {
      const multiSelect = event.ctrlKey || event.metaKey;
      const rangeSelect = event.shiftKey;

      if (rangeSelect && selectedFiles.length > 0) {
        const lastSelected = selectedFiles[selectedFiles.length - 1];
        const currentIndex = files.findIndex((f) => f.path === file.path);
        const lastIndex = files.findIndex((f) => f.path === lastSelected.path);

        if (currentIndex !== -1 && lastIndex !== -1) {
          const start = Math.min(currentIndex, lastIndex);
          const end = Math.max(currentIndex, lastIndex);
          const rangeFiles = files.slice(start, end + 1);
          onSelectionChange(rangeFiles);
        }
      } else if (multiSelect) {
        const isSelected = selectedPaths.has(file.path);
        if (isSelected) {
          onSelectionChange(selectedFiles.filter((f) => f.path !== file.path));
        } else {
          onSelectionChange([...selectedFiles, file]);
        }
      } else {
        onSelectionChange([file]);
      }
    }
  };

  const handleGridClick = (event: React.MouseEvent) => {
    if (gridRef.current && !createIntent) {
      gridRef.current.focus();
    }

    if (
      event.target === event.currentTarget &&
      !isSelecting &&
      !justFinishedSelecting
    ) {
      onSelectionChange([]);
    }
  };
  return {
    touchSelection,
    handleGridClick,
    handleMouseDown,
    handleMouseMove,
    handleMouseUp,
    handleFileClick,
    isSelecting,
    selectionRect,
  };
}

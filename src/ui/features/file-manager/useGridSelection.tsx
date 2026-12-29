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
    viewMode = "grid",
    createIntent,
  } = props;
  const {
    gridRef,
    LIST_ROW_H,
    CONTENT_PAD,
    LIST_HEADER_H,
    GRID_ROW_H,
    gridRowCount,
    GRID_GAP,
    gridCols,
    clickingFileRef,
    selectedPaths,
  } = layout;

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

        if (gridRef.current) {
          const selectionBox = {
            left: x,
            top: y,
            right: x + width,
            bottom: y + height,
          };

          // Virtual list: only visible DOM nodes exist. For list mode compute
          // selection from scroll position + fixed row height so drag-select
          // still covers off-screen rows.
          if (viewMode === "list" && files.length > 0) {
            const scrollTop = gridRef.current.scrollTop;
            const createExtra =
              (createIntent ? LIST_ROW_H : 0) +
              (props.parentPath && props.onNavigateUp ? LIST_ROW_H : 0);
            const contentTop =
              selectionBox.top +
              scrollTop -
              CONTENT_PAD -
              LIST_HEADER_H -
              createExtra;
            const contentBottom =
              selectionBox.bottom +
              scrollTop -
              CONTENT_PAD -
              LIST_HEADER_H -
              createExtra;
            const startIdx = Math.max(0, Math.floor(contentTop / LIST_ROW_H));
            const endIdx = Math.min(
              files.length - 1,
              Math.ceil(contentBottom / LIST_ROW_H) - 1,
            );
            if (endIdx >= startIdx) {
              onSelectionChange(files.slice(startIdx, endIdx + 1));
            } else {
              onSelectionChange([]);
            }
            return;
          }

          if (viewMode === "grid" && files.length > 0) {
            const scrollTop = gridRef.current.scrollTop;
            const createExtra = createIntent ? GRID_ROW_H : 0;
            const contentTop =
              selectionBox.top + scrollTop - CONTENT_PAD - createExtra;
            const contentBottom =
              selectionBox.bottom + scrollTop - CONTENT_PAD - createExtra;
            const startRow = Math.max(0, Math.floor(contentTop / GRID_ROW_H));
            const endRow = Math.min(
              gridRowCount - 1,
              Math.ceil(contentBottom / GRID_ROW_H),
            );
            // Column range from X within padded content.
            const contentLeft = selectionBox.left - CONTENT_PAD;
            const contentRight = selectionBox.right - CONTENT_PAD;
            const cellW =
              (gridRef.current.clientWidth - CONTENT_PAD * 2 + GRID_GAP) /
              gridCols;
            const startCol = Math.max(0, Math.floor(contentLeft / cellW));
            const endCol = Math.min(
              gridCols - 1,
              Math.ceil(contentRight / cellW),
            );
            // The rows the box touches, then the columns in them.
            const rows = files.slice(
              startRow * gridCols,
              Math.max(0, (endRow + 1) * gridCols),
            );
            onSelectionChange(
              rows.filter((_, i) => {
                const column = i % gridCols;
                return column >= startCol && column <= endCol;
              }),
            );
            return;
          }

          const fileElements =
            gridRef.current.querySelectorAll("[data-file-path]");
          const selectedPaths: string[] = [];

          fileElements.forEach((element) => {
            const elementRect = element.getBoundingClientRect();
            const containerRect = gridRef.current!.getBoundingClientRect();

            const relativeElementRect = {
              left: elementRect.left - containerRect.left,
              top: elementRect.top - containerRect.top,
              right: elementRect.right - containerRect.left,
              bottom: elementRect.bottom - containerRect.top,
            };

            const intersects = !(
              relativeElementRect.right < selectionBox.left ||
              relativeElementRect.left > selectionBox.right ||
              relativeElementRect.bottom < selectionBox.top ||
              relativeElementRect.top > selectionBox.bottom
            );

            if (intersects) {
              const filePath = element.getAttribute("data-file-path");
              if (filePath) {
                selectedPaths.push(filePath);
              }
            }
          });

          const newSelection = files.filter((file) =>
            selectedPaths.includes(file.path),
          );
          onSelectionChange(newSelection);
        }
      }
    },
    [
      isSelecting,
      selectionStart,
      files,
      onSelectionChange,
      viewMode,
      GRID_GAP,
      createIntent,
      gridCols,
      gridRowCount,
      CONTENT_PAD,
      GRID_ROW_H,
      LIST_HEADER_H,
      LIST_ROW_H,
      gridRef,
      props.onNavigateUp,
      props.parentPath,
    ],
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

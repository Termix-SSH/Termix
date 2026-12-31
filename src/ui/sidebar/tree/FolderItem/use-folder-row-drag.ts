import { useState, type DragEvent } from "react";

interface FolderDragOptions {
  path: string;
  virtual: boolean;
  /** Only holds hosts someone else shared. */
  foreign?: boolean;
  arrangeMode: boolean;
  draggedHostIds: string[] | null;
  onMoveHostsToFolder: (hostIds: string[], targetPath: string) => void;
  onMoveFolderInto?: (targetPath: string) => void;
  onReorderDrop?: (targetKey: string, position: "before" | "after") => void;
  onFolderDragStart?: (folderPath: string) => void;
  onFolderDragEnd?: () => void;
  reorderEdge: "before" | "after" | null;
  onReorderHoverChange?: (edge: "before" | "after" | null) => void;
}

const claim = (event: DragEvent) => {
  event.preventDefault();
  event.stopPropagation();
};

/**
 * Dragging a folder's header and dropping on it. The drop zones live on the
 * header, not on the wrapper around the folder's whole subtree: measuring the
 * edges against the expanded subtree made the before/after split land hundreds
 * of pixels away from the header under the pointer.
 */
export function useFolderRowDrag({
  path,
  virtual,
  foreign,
  arrangeMode,
  draggedHostIds,
  onMoveHostsToFolder,
  onMoveFolderInto,
  onReorderDrop,
  onFolderDragStart,
  onFolderDragEnd,
  reorderEdge,
  onReorderHoverChange,
}: FolderDragOptions) {
  const [dragOver, setDragOver] = useState(false);
  const canDrag = arrangeMode && !virtual && !foreign;
  // Hosts land IN the folder; the header's own top and bottom edges reorder it
  // among its siblings.
  const takesDrop = !virtual && (!!draggedHostIds || !!onMoveFolderInto);
  const reorders = arrangeMode && !!onReorderDrop && !virtual;

  const onDragOver = (event: DragEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const offset = event.clientY - rect.top;
    const band = Math.min(8, rect.height * 0.3);
    if (takesDrop && offset > band && offset < rect.height - band) {
      claim(event);
      onReorderHoverChange?.(null);
      setDragOver(true);
    } else if (reorders) {
      claim(event);
      setDragOver(false);
      onReorderHoverChange?.(offset < rect.height / 2 ? "before" : "after");
    }
  };

  const dropInto = (event: DragEvent) => {
    const into =
      dragOver && !virtual
        ? onMoveFolderInto
          ? () => onMoveFolderInto(path)
          : draggedHostIds
            ? () => onMoveHostsToFolder(draggedHostIds, path)
            : null
        : null;
    if (!into) return false;
    claim(event);
    setDragOver(false);
    into();
    return true;
  };

  return {
    dragOver,
    canDrag,
    dragProps: {
      draggable: canDrag,
      onDragStart: (event: DragEvent) => {
        if (!canDrag) return;
        event.dataTransfer.effectAllowed = "move";
        onFolderDragStart?.(path);
      },
      onDragEnd: () => {
        setDragOver(false);
        onReorderHoverChange?.(null);
        onFolderDragEnd?.();
      },
      onDragOver,
      onDragLeave: (event: DragEvent) => {
        if (event.currentTarget === event.target) setDragOver(false);
      },
      onDrop: (event: DragEvent) => {
        if (dropInto(event) || !reorders || !reorderEdge) return;
        claim(event);
        onReorderDrop?.(`folder:${path}`, reorderEdge);
        onReorderHoverChange?.(null);
      },
    },
  };
}

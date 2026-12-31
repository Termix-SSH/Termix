import { useState, type DragEvent } from "react";

/**
 * A row's drag and drop: its edges reorder, its middle nests the dragged host
 * under this one.
 */
export function useHostRowDrag({
  hostId,
  canDrag,
  arrangeMode,
  draggedHostIds,
  onDropChildHosts,
  onReorderDrop,
  reorderEdge,
  onReorderHoverChange,
  onDragStart,
  onDragEnd,
}: {
  hostId: string;
  canDrag: boolean;
  arrangeMode: boolean;
  draggedHostIds: string[] | null;
  onDropChildHosts?: (hostIds: string[]) => void;
  onReorderDrop?: (position: "before" | "after") => void;
  reorderEdge: "before" | "after" | null;
  onReorderHoverChange?: (edge: "before" | "after" | null) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
}) {
  const [parentDragOver, setParentDragOver] = useState(false);
  // The middle band nests the dragged host under this one; the top/bottom
  // bands reorder. Both live on the same row, so the pointer's position
  // inside it picks the intent instead of a modifier key.
  const acceptsChildDrop =
    arrangeMode &&
    !!onDropChildHosts &&
    !!draggedHostIds &&
    !draggedHostIds.includes(hostId);

  const dragProps = {
    draggable: canDrag,
    onDragStart: (e: DragEvent<HTMLDivElement>) => {
      if (!canDrag) return;
      e.dataTransfer.effectAllowed = "move";
      // Without an explicit drag image the browser snapshots the whole row
      // including its open action tray, which drags a tall block around
      // and reads as the UI overlapping itself. Use the name row instead.
      const label =
        e.currentTarget.querySelector<HTMLElement>("[data-drag-label]");
      if (label) {
        const rect = label.getBoundingClientRect();
        e.dataTransfer.setDragImage(
          label,
          Math.min(e.clientX - rect.left, rect.width),
          rect.height / 2,
        );
      }
      onDragStart?.();
    },
    onDragEnd: () => {
      onReorderHoverChange?.(null);
      setParentDragOver(false);
      onDragEnd?.();
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!arrangeMode) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const offset = e.clientY - rect.top;
      // Reordering is the common intent, so the edge bands get most of the
      // row: only the middle third nests. A 10px floor keeps the bands
      // hittable on a compact row, and measuring against the name row's
      // height (not the row's, which grows with an open tray) keeps the
      // split where the pointer expects it on a tall row.
      const NAME_ROW = 34;
      const effective = Math.min(rect.height, NAME_ROW);
      const band = Math.max(10, effective / 3);
      const wantsNest =
        acceptsChildDrop && offset > band && offset < rect.height - band;

      if (wantsNest) {
        e.preventDefault();
        e.stopPropagation();
        onReorderHoverChange?.(null);
        setParentDragOver(true);
        return;
      }
      if (onReorderDrop) {
        e.preventDefault();
        e.stopPropagation();
        setParentDragOver(false);
        onReorderHoverChange?.(offset < rect.height / 2 ? "before" : "after");
      }
    },
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (e.currentTarget === e.target) {
        setParentDragOver(false);
      }
    },
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (!arrangeMode) return;
      if (parentDragOver && acceptsChildDrop && draggedHostIds) {
        e.preventDefault();
        e.stopPropagation();
        setParentDragOver(false);
        onDropChildHosts?.(draggedHostIds);
        return;
      }
      if (onReorderDrop && reorderEdge) {
        e.preventDefault();
        e.stopPropagation();
        onReorderDrop(reorderEdge);
        onReorderHoverChange?.(null);
      }
    },
  };

  return { parentDragOver, dragProps };
}

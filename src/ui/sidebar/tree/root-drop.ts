import type React from "react";

/**
 * The tree's own empty space takes a drop to the top level. Rows bubble
 * their drag events there too, so only the box itself counts.
 */
export function rootDropProps({
  hostIds,
  onOver,
  onDrop,
}: {
  /** The hosts being dragged, or null when a drop would do nothing. */
  hostIds: string[] | null;
  onOver: (over: boolean) => void;
  onDrop: (hostIds: string[]) => void;
}) {
  const own = (e: React.DragEvent) => e.currentTarget === e.target;
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!hostIds || !own(e)) return;
      e.preventDefault();
      onOver(true);
    },
    onDragLeave: (e: React.DragEvent) => {
      if (own(e)) onOver(false);
    },
    onDragEnd: () => onOver(false),
    onDrop: (e: React.DragEvent) => {
      onOver(false);
      if (!hostIds || !own(e)) return;
      e.preventDefault();
      onDrop(hostIds);
    },
  };
}

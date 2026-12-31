import { useState } from "react";

export type DropEdge = "before" | "after" | null;

/**
 * The row being dragged in manual sort and the one it is over. Kept for the
 * whole tree, so only one row can ever show the drop line.
 */
export function useReorderDrag() {
  const [dragged, setDragged] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const [hoverEdge, setHoverEdge] = useState<DropEdge>(null);

  const hover = (key: string, edge: DropEdge) => {
    setHoverKey(edge ? key : null);
    setHoverEdge(edge);
  };
  const end = () => {
    setDragged(null);
    setHoverKey(null);
    setHoverEdge(null);
  };
  return { dragged, hoverKey, hoverEdge, start: setDragged, hover, end };
}

export type ReorderDrag = ReturnType<typeof useReorderDrag>;

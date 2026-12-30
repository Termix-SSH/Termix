import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { isSmartPath } from "../smart-folders";
import { FOLDER_ROW_HEIGHT, hostRowHeight, type RowLook } from "./row-heights";
import { isFolder, slotKey, type VirtualRow } from "./visible-rows";

/** Draws only the rows in view, from a guess at each row's height. */
export function useTreeVirtualizer({
  rows,
  look,
  open,
  revealed,
}: {
  rows: VirtualRow[];
  look: Omit<RowLook, "touch">;
  /** What is open on which row, by parent path and host id. */
  open: {
    trayHostId: string | null;
    menuHostId: string | null;
    hoveredHostId: string | null;
    selectionMode: boolean;
  };
  /** A host to scroll to once the tree has unfolded down to it. */
  revealed: { hostId: string } | null;
}) {
  const list = useRef<HTMLDivElement>(null);
  const { density, trayTrigger, showTags, showAddress, showResourceBars } =
    look;
  const touch =
    typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
  const { trayHostId, menuHostId, hoveredHostId, selectionMode } = open;

  const rowHeight = useCallback(
    (index: number) => {
      const row = rows[index];
      if (!row || isFolder(row.item)) return FOLDER_ROW_HEIGHT;
      const slot = `${row.parentPath}>${row.item.id}`;
      return hostRowHeight(
        row.item,
        {
          density,
          trayTrigger,
          showTags,
          showAddress,
          showResourceBars,
          touch,
        },
        {
          trayOpen: trayHostId === slot,
          menuOpen: menuHostId === slot,
          hovered: hoveredHostId === slot,
          selectionMode,
        },
      );
    },
    [
      rows,
      density,
      trayTrigger,
      showTags,
      showAddress,
      showResourceBars,
      touch,
      trayHostId,
      menuHostId,
      hoveredHostId,
      selectionMode,
    ],
  );

  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current,
    estimateSize: rowHeight,
    overscan: 12,
    // The library rounds each measurement to a whole pixel. Rows here land on
    // fractions, and rounding up leaves a sliver under every one of them.
    measureElement: (element, entry) => {
      const box = entry?.borderBoxSize?.[0];
      return box ? box.blockSize : element.getBoundingClientRect().height;
    },
    getItemKey: (index) => {
      const row = rows[index];
      return row ? slotKey(row) : index;
    },
  });

  // measure() wipes the whole size cache, so it only runs when every row's
  // shape changes at once. Hover and tray change one row, which measures
  // itself again.
  useLayoutEffect(() => {
    virtualizer.measure();
    // Rebuild the cache before measuring the mounted rows again.
    virtualizer.getTotalSize();
    // Unchanged rows would not be measured again on their own.
    list.current
      ?.querySelectorAll<HTMLElement>("[data-index]")
      .forEach((element) => virtualizer.measureElement(element));
  }, [
    virtualizer,
    density,
    trayTrigger,
    showTags,
    showResourceBars,
    showAddress,
  ]);

  const waiting = useRef<string | null>(null);
  useEffect(() => {
    waiting.current = revealed?.hostId ?? null;
  }, [revealed]);
  useEffect(() => {
    const hostId = waiting.current;
    if (!hostId) return;
    const index = rows.findIndex(
      (row) =>
        !isSmartPath(row.parentPath) &&
        !isFolder(row.item) &&
        String(row.item.id) === hostId,
    );
    if (index < 0) return;
    waiting.current = null;
    virtualizer.scrollToIndex(index, { align: "auto" });
  }, [revealed, rows, virtualizer]);

  return { list, virtualizer };
}

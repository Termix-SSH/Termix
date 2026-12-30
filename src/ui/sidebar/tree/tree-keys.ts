import { canArrangeHost } from "@/hosts/editor/host-permissions";
import { isSmartPath } from "../smart-folders";
import type { useTreeFocus } from "./hooks/useTreeFocus";
import type { RowMoves } from "./row-moves-context";
import { isFolder, rowKey, slotKey, type VirtualRow } from "./visible-rows";

/** The tree's own keys, ahead of the arrow handling. */
export function treeKeyHandler({
  rows,
  arrangeMode,
  selectAll,
  rowMoves,
  treeFocus,
}: {
  rows: VirtualRow[];
  arrangeMode: boolean;
  /** Ticks every host; left out outside selection mode. */
  selectAll?: () => void;
  rowMoves: RowMoves;
  treeFocus: ReturnType<typeof useTreeFocus>;
}) {
  /** Alt and an arrow moves the focused row among its siblings. */
  const moveFocusedRow = (event: React.KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    const up = event.key === "ArrowUp";
    if (!arrangeMode || !event.altKey) return false;
    if (!up && event.key !== "ArrowDown") return false;
    if (target.getAttribute("role") !== "treeitem") return false;
    const index = target.closest<HTMLElement>("[data-index]")?.dataset.index;
    const row = rows[Number(index)];
    event.preventDefault();
    if (!row || isSmartPath(row.parentPath)) return true;
    if (!isFolder(row.item) && !canArrangeHost(row.item)) return true;
    rowMoves.step(rowKey(row.item), up ? -1 : 1);
    treeFocus.keep(slotKey(row));
    return true;
  };

  return (event: React.KeyboardEvent<HTMLElement>) => {
    if (moveFocusedRow(event)) return;
    const ctrlA =
      (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a";
    if (selectAll && ctrlA) {
      event.preventDefault();
      selectAll();
      return;
    }
    treeFocus.onKeyDown(event);
  };
}

/** Shift and an arrow ticks the hosts it steps across. */
export function tickAcross(
  rows: VirtualRow[],
  ticked: Set<string>,
  from: number,
  to: number,
): Set<string> {
  const ids = [from, to].flatMap((index) => {
    const item = rows[index].item;
    return isFolder(item) ? [] : [item.id];
  });
  return new Set([...ticked, ...ids]);
}

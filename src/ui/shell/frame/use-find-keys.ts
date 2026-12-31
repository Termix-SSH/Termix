import { useState, useEffect, type KeyboardEvent } from "react";
import type { FindItem, FindSection } from "@/shell/frame/find-types";

export const LIST_ID = "find-results";
export const optionId = (item: FindItem) => `find-${item.id}`;

/** Arrow keys and Enter for a search box over a find list. */
export function useFindKeys(
  sections: FindSection[],
  onDone?: () => void,
  resetOn?: unknown,
) {
  // All items in order, for arrow key moves across sections.
  const items = sections.flatMap((section) => section.items);
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [resetOn]);
  const run = (item: FindItem | undefined) => {
    if (!item || item.disabled) return;
    item.run();
    onDone?.();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (!items.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((at) => (at + 1) % items.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((at) => (at - 1 + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(items[Math.min(index, items.length - 1)]);
    }
  };
  const current = items[Math.min(index, items.length - 1)];
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    if (current)
      document.getElementById(optionId(current))?.scrollIntoView?.({
        block: "nearest",
      });
    // The sidebar shows found hosts in its tree instead of the list.
    setShown(
      current && document.getElementById(optionId(current))
        ? optionId(current)
        : undefined,
    );
  }, [current]);
  /** Ties the search box to the list, so the picked result is read out. */
  const inputProps = {
    role: "combobox",
    "aria-autocomplete": "list",
    "aria-expanded": items.length > 0,
    "aria-controls": items.length > 0 ? LIST_ID : undefined,
    "aria-activedescendant": shown,
  } as const;
  return { index, setIndex, onKeyDown, run, items, inputProps };
}

import { useState, useEffect, type KeyboardEvent } from "react";
import {
  type FindSection,
  flattenSections,
  type FindItem,
} from "@/shell/frame/find";

/** Arrow keys and Enter for a search box over a find list. */
export function useFindKeys(
  sections: FindSection[],
  onDone?: () => void,
  resetOn?: unknown,
) {
  const items = flattenSections(sections);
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
  return { index, setIndex, onKeyDown, run, items };
}

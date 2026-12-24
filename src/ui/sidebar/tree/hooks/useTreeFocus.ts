import {
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
} from "react";
import { inlineSign } from "@/i18n/direction";

export interface TreeRow {
  key: string;
  depth: number;
  /** Undefined for a row with nothing under it. */
  open?: boolean;
}

/**
 * Arrow keys in the host tree. One row is in the tab order at a time and
 * the others are reached with the arrows, as screen readers expect of a tree.
 * Only the rows in view are drawn, so a move scrolls first and focuses the
 * row once it is there.
 */
export function useTreeFocus({
  rows,
  list,
  scrollTo,
  toggle,
  onMove,
}: {
  rows: TreeRow[];
  list: React.RefObject<HTMLElement | null>;
  scrollTo: (index: number) => void;
  toggle: (index: number) => void;
  /** After an arrow key: from and to, and whether Shift was held. */
  onMove?: (from: number, to: number, shift: boolean) => void;
}) {
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  const [, lookAgain] = useState(0);
  const kept = useRef<{ keys: string[]; until: number } | null>(null);

  const focusWanted = () => {
    if (wanted.current === null) return;
    const index = rows.findIndex((row) => row.key === wanted.current);
    if (index < 0) return;
    const row = list.current?.querySelector<HTMLElement>(
      `[data-index="${index}"] [role=treeitem]`,
    );
    if (!row) return;
    wanted.current = null;
    row.focus({ preventScroll: true });
  };
  useLayoutEffect(focusWanted);

  /** Focuses a row by key, now or once it is drawn. */
  const focusKey = (key: string) => {
    wanted.current = key;
    setActiveKey(key);
    const index = rows.findIndex((row) => row.key === key);
    if (index >= 0) scrollTo(index);
    // Until the row is drawn the list itself holds the focus.
    list.current?.focus();
    focusWanted();
  };

  /**
   * After a move the row is drawn anew and the focus with it is gone. Puts it
   * on the first of these rows that is there, for a few seconds.
   */
  const keep = (...keys: string[]) => {
    kept.current = { keys, until: Date.now() + 5000 };
    // A menu gives its focus back after the row is drawn: look once more.
    window.setTimeout(() => lookAgain((times) => times + 1), 1000);
  };
  useLayoutEffect(() => {
    if (!kept.current || document.activeElement !== document.body) return;
    const { keys, until } = kept.current;
    if (Date.now() > until) kept.current = null;
    else {
      const key = keys.find((one) => rows.some((row) => row.key === one));
      if (key) focusKey(key);
    }
  });

  const indexOf = (target: EventTarget) => {
    const element = target as HTMLElement;
    if (element.getAttribute("role") !== "treeitem") return -1;
    return Number(
      element.closest<HTMLElement>("[data-index]")?.dataset.index ?? -1,
    );
  };

  const onFocus = (event: FocusEvent) => {
    const index = indexOf(event.target);
    if (rows[index]) setActiveKey(rows[index].key);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const at = indexOf(event.target);
    const row = rows[at];
    if (!row || event.defaultPrevented) return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const forward = inlineSign() > 0 ? "ArrowRight" : "ArrowLeft";
    const back = inlineSign() > 0 ? "ArrowLeft" : "ArrowRight";
    let to = -1;
    if (event.key === "ArrowDown") to = Math.min(at + 1, rows.length - 1);
    else if (event.key === "ArrowUp") to = Math.max(at - 1, 0);
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = rows.length - 1;
    else if (event.key === forward) {
      if (row.open === false) toggle(at);
      else if (row.open && rows[at + 1]?.depth > row.depth) to = at + 1;
    } else if (event.key === back) {
      if (row.open) toggle(at);
      else
        for (to = at - 1; to >= 0; to--) if (rows[to].depth < row.depth) break;
    } else return;
    event.preventDefault();
    if (to < 0 || to === at) return;
    onMove?.(at, to, event.shiftKey);
    focusKey(rows[to].key);
  };

  return { activeKey, focusKey, keep, onFocus, onKeyDown };
}

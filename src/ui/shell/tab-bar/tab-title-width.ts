import { useEffect, useState } from "react";

export const TAB_TITLE_WIDTHS = ["small", "medium", "large", "none"] as const;

export type TabTitleWidth = (typeof TAB_TITLE_WIDTHS)[number];

export const DEFAULT_TAB_TITLE_WIDTH: TabTitleWidth = "medium";

const STORAGE_KEY = "tabTitleMaxWidth";
const CHANGED_EVENT = "tabTitleMaxWidthChanged";

const WIDTH_PX: Record<TabTitleWidth, number | null> = {
  small: 120,
  medium: 200,
  large: 320,
  none: null,
};

function isTabTitleWidth(value: unknown): value is TabTitleWidth {
  return TAB_TITLE_WIDTHS.includes(value as TabTitleWidth);
}

/** The saved tab title width, or the default. */
export function readTabTitleWidth(): TabTitleWidth {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return isTabTitleWidth(saved) ? saved : DEFAULT_TAB_TITLE_WIDTH;
  } catch {
    return DEFAULT_TAB_TITLE_WIDTH;
  }
}

export function saveTabTitleWidth(width: TabTitleWidth): void {
  try {
    localStorage.setItem(STORAGE_KEY, width);
  } catch {
    // Only lasts until a reload then.
  }
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

/** Longest a tab title may draw before it ends in an ellipsis, or null. */
export function tabTitleMaxPx(width: TabTitleWidth): number | null {
  return WIDTH_PX[width];
}

/** The tab title width, kept in step with the setting and other windows. */
export function useTabTitleWidth(): TabTitleWidth {
  const [width, setWidth] = useState(readTabTitleWidth);
  useEffect(() => {
    const sync = () => setWidth(readTabTitleWidth());
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === STORAGE_KEY) sync();
    };
    window.addEventListener(CHANGED_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGED_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return width;
}

import { useEffect } from "react";
import type { Tab } from "@/types/ui-types";
import { isSessionTabType } from "@/registry/tab-registry";
import { hasTabCloseGuard } from "../tab-close-guards";
import { isSplitTab } from "../split/split-tabs";

/**
 * Where a tab shows while the tab bar is off, so none is left open where it
 * can't be seen or closed:
 * - tool: a saved host's tab, in that host's tool row, closed from there or
 *   from the host in the tree.
 * - session: a live session with no saved host (a local terminal, quick
 *   connect), listed in the sidebar with a close button.
 * - page: a page like Settings or Credentials. It closes once another tab
 *   comes to the front; its sidebar row or button opens it again. A page
 *   with unsaved changes stays open and is listed like a session.
 * - split: listed in the sidebar like a session, closed from there.
 * - dashboard: the Dashboard row; it never closes.
 */
export type TabPlace = "dashboard" | "split" | "tool" | "session" | "page";

export function tabPlace(
  tab: Tab,
  savedHost: (id: string) => boolean,
): TabPlace {
  if (tab.type === "dashboard") return "dashboard";
  if (isSplitTab(tab)) return "split";
  if (tab.host) return savedHost(String(tab.host.id)) ? "tool" : "session";
  return isSessionTabType(tab.type) ? "session" : "page";
}

/**
 * What the sidebar lists while the tab bar is off: sessions, splits, and
 * pages left open behind the front tab because they hold unsaved changes.
 */
export function sessionTabs(
  tabs: Tab[],
  savedHost: (id: string) => boolean,
  activeId = "",
  guarded: (tabId: string) => boolean = hasTabCloseGuard,
): Tab[] {
  return tabs.filter((tab) => {
    if (tab.parentSplitTabId) return false;
    const place = tabPlace(tab, savedHost);
    if (place === "session" || place === "split") return true;
    return place === "page" && tab.id !== activeId && guarded(tab.id);
  });
}

/** Pages left behind: open, not in front, not in a split, nothing unsaved. */
export function pagesLeftBehind(
  tabs: Tab[],
  activeId: string,
  guarded: (tabId: string) => boolean = hasTabCloseGuard,
): Tab[] {
  return tabs.filter(
    (tab) =>
      tab.id !== activeId &&
      !tab.parentSplitTabId &&
      tabPlace(tab, () => false) === "page" &&
      !guarded(tab.id),
  );
}

/**
 * With the tab bar off, closes each page once something else comes to the
 * front, so pages never pile up out of sight.
 */
export function useClosePagesLeftBehind(
  enabled: boolean,
  tabs: {
    list: Tab[];
    activeId: string;
    ready: boolean;
    close: (id: string) => unknown;
  },
): void {
  const { list, activeId, ready, close } = tabs;
  useEffect(() => {
    if (!enabled || !ready) return;
    for (const tab of pagesLeftBehind(list, activeId)) void close(tab.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the front tab changes, not on every list change
  }, [enabled, ready, activeId]);
}

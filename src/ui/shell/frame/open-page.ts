import type { Tab } from "@/types/ui-types";
import { getTabType } from "@/shell/tab-registry";
import { findPane } from "@/shell/split/split-tree";
import { isSplitTab } from "@/shell/split/split-tabs";
import {
  companionApplies,
  companionKey,
  listCompanionDefs,
  patchCompanionState,
} from "@/shell/terminal-side-list";
import { requestManage } from "@/manage/manage-requests";
import { pageTabType } from "./pages";

/** The tab the user works in: the active one, or the focused pane of a split. */
export function frontTab(tabs: Tab[], activeId: string): Tab | undefined {
  const active = tabs.find((tab) => tab.id === activeId);
  if (!active || !isSplitTab(active)) return active;
  const paneTabId = findPane(active.split, active.split.focusedPaneId)?.tabId;
  return tabs.find((tab) => tab.id === paneTabId);
}

/** Opens a page's list beside the terminal in front, when it has one. */
export function openBesideTerminal(tab: Tab | undefined, id: string): boolean {
  if (!tab || !getTabType(tab.type)?.commandTarget) return false;
  const def = listCompanionDefs().find(
    (entry) =>
      entry.id === id || (entry.pluginId === id && entry.id === `${id}.${id}`),
  );
  if (!def || !companionApplies(def, tab)) return false;
  patchCompanionState(companionKey(tab), { seen: true, openId: def.id });
  return true;
}

interface PageOpenDeps {
  tabs: Tab[];
  activeId: string;
  openSingleton: (type: string) => unknown;
}

/**
 * What used to open in the sidebar now opens as a page. Snippets on a
 * terminal opens beside it instead, so it can type into it.
 */
export function openPageWith(deps: PageOpenDeps, id: string): void {
  if (openBesideTerminal(frontTab(deps.tabs, deps.activeId), id)) return;
  if (id === "credentials") {
    requestManage({ kind: "browse", mode: "credentials" });
    return;
  }
  if (id === "hosts") {
    requestManage({ kind: "browse", mode: "hosts" });
    return;
  }
  deps.openSingleton(pageTabType(id));
}

/** Closes the page a plugin asked to close, if it is open. */
export function closePageWith(
  deps: Omit<PageOpenDeps, "openSingleton"> & {
    close: (tabId: string) => unknown;
  },
  id: string,
): void {
  const type = pageTabType(id);
  const tab = deps.tabs.find((entry) => entry.type === type);
  if (tab) void deps.close(tab.id);
}

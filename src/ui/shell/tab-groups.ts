// Named groups of tabs. A tab carries its group's name; which groups are
// folded is kept for this browser.
import { useSyncExternalStore } from "react";
import { createListeners } from "@/lib/listeners";
import type { Tab } from "@/types/ui-types";

export const MAX_GROUP_NAME = 40;

/** Puts each group's tabs side by side, where the first of them is. */
export function clusterGroups(tabs: Tab[]): Tab[] {
  const placed = new Set<string>();
  const next = tabs.flatMap((tab) => {
    if (!tab.group) return [tab];
    if (placed.has(tab.group)) return [];
    placed.add(tab.group);
    return tabs.filter((other) => other.group === tab.group);
  });
  return next.some((tab, i) => tab !== tabs[i]) ? next : tabs;
}

export function groupNames(tabs: Tab[]): string[] {
  return [...new Set(tabs.flatMap((tab) => (tab.group ? [tab.group] : [])))];
}

const FOLDED_KEY = "termix_foldedGroups";
let folded: ReadonlySet<string> | null = null;
const foldListeners = createListeners();

function foldedGroups(): ReadonlySet<string> {
  if (folded) return folded;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
    folded = new Set(
      Array.isArray(saved) ? saved.filter((n) => typeof n === "string") : [],
    );
  } catch {
    folded = new Set();
  }
  return folded;
}

export function setGroupFolded(name: string, fold: boolean): void {
  const next = new Set(foldedGroups());
  if (fold) next.add(name);
  else next.delete(name);
  folded = next;
  localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
  foldListeners.emit();
}

export function useFoldedGroups(): ReadonlySet<string> {
  return useSyncExternalStore(foldListeners.subscribe, foldedGroups);
}

// The tab waiting for the name of its new group.
let naming: string | null = null;
const namingListeners = createListeners();

export function askGroupName(tabId: string | null): void {
  naming = tabId;
  namingListeners.emit();
}

export function useGroupNaming(): string | null {
  return useSyncExternalStore(namingListeners.subscribe, () => naming);
}

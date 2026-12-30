import type { Tab } from "@/types/ui-types";

/** Each host's open tabs, in tab order. */
export function tabsByHost(tabs: Tab[]): Map<string, Tab[]> {
  const groups = new Map<string, Tab[]>();
  for (const tab of tabs)
    if (tab.host) {
      const group = groups.get(tab.host.id);
      if (group) group.push(tab);
      else groups.set(tab.host.id, [tab]);
    }
  return groups;
}

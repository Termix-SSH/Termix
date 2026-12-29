import type { Tab } from "@/types/ui-types";

/** The tab's number for the Alt+number keys, when numbers are on. */
export function tabNumber(tabs: Tab[], index: number): number {
  return tabs.slice(0, index).filter((t) => t.type !== "dashboard").length + 1;
}

import type { Tab } from "@/types/ui-types";

export function tabLabel(tab: Tab): string {
  return tab.customLabel || tab.label;
}

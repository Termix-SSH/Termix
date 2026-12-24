import { createContext, useContext } from "react";
import type { TabContextTab } from "@/types/index";

type Tab = TabContextTab;

export interface TabContextType {
  tabs: Tab[];
  currentTab: number | null;
  allSplitScreenTab: number[];
  addTab: (tab: Omit<Tab, "id">) => number;
  removeTab: (tabId: number) => void;
  setCurrentTab: (tabId: number) => void;
  setSplitScreenTab: (tabId: number) => void;
  getTab: (tabId: number) => Tab | undefined;
  reorderTabs: (fromIndex: number, toIndex: number) => void;
  updateHostConfig: (
    hostId: number,
    newHostConfig: {
      id: number;
      name?: string;
      username: string;
      ip: string;
      port: number;
    },
  ) => void;
  updateTab: (tabId: number, updates: Partial<Omit<Tab, "id">>) => void;
}

export const TabContext = createContext<TabContextType | undefined>(undefined);

export function useTabs() {
  const context = useContext(TabContext);
  if (context === undefined) {
    throw new Error("useTabs must be used within a TabProvider");
  }
  return context;
}

export function useTabsSafe(): TabContextType {
  return useContext(TabContext) ?? NOOP_TABS;
}

export const NOOP_TABS: TabContextType = {
  tabs: [],
  currentTab: null,
  allSplitScreenTab: [],
  addTab: () => -1,
  removeTab: () => {},
  setCurrentTab: () => {},
  setSplitScreenTab: () => {},
  getTab: () => undefined,
  reorderTabs: () => {},
  updateHostConfig: () => {},
  updateTab: () => {},
};

import { createContext, useContext } from "react";
import type { ShellController } from "./types";
import type { TabStageStore } from "@/shell/stage/tab-stage-store";

export const ShellControllerContext = createContext<ShellController | null>(
  null,
);
export const TabStageContext = createContext<TabStageStore | null>(null);

/** The live shell, for core layout code. Throws outside the shell. */
export function useShellController(): ShellController {
  const controller = useContext(ShellControllerContext);
  if (!controller) throw new Error("useShellController outside the shell");
  return controller;
}

/** The live shell, or null outside it. */
export function useOptionalShellController(): ShellController | null {
  return useContext(ShellControllerContext);
}

export function useTabStageStore(): TabStageStore {
  const store = useContext(TabStageContext);
  if (!store) throw new Error("useTabStageStore outside the shell");
  return store;
}

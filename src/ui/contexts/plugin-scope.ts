import { createContext, useContext } from "react";

export const PluginScopeContext = createContext<string | null>(null);

/** The plugin whose component is rendering, or null in core UI. */
export function usePluginScope(): string | null {
  return useContext(PluginScopeContext);
}

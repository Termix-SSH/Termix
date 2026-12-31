import { createContext, useContext } from "react";

/**
 * The "pluginId.key" switches the Tools card already shows, so a tool's own
 * settings leave out its on and off switch.
 */
export const ToolSwitchesContext = createContext<ReadonlySet<string>>(
  new Set(),
);

export function useToolSwitchShown(pluginId: string, key: string): boolean {
  return useContext(ToolSwitchesContext).has(`${pluginId}.${key}`);
}

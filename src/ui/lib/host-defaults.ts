import { createContext, useContext } from "react";
import type { HostDefaultsContextValue } from "@/lib/host-defaults-context";

export const HostDefaultsContext =
  createContext<HostDefaultsContextValue | null>(null);
/** Whether the editor is editing a level of defaults rather than a host. */
export function useIsDefaultsEditor(): boolean {
  return useContext(HostDefaultsContext)?.mode === "defaults";
}

import { createContext, useContext } from "react";
import type {
  HostDefaultSource,
  HostDefaultsLevel,
} from "@/types/host-defaults";

export interface HostDefaultsContextValue {
  mode: "host" | "defaults";
  /** The level being edited, in the defaults editor. */
  level?: HostDefaultsLevel;
  /** A host's own value, or a value set at the level being edited. */
  isOwn: (fullKey: string) => boolean;
  /** Where the value it would otherwise have comes from. */
  source: (fullKey: string) => HostDefaultSource | undefined;
  /** Follows the default again, or clears the value at this level. */
  reset: (fullKey: string) => void;
  /** Whether the key can have a default here at all. */
  isAvailable: (fullKey: string) => boolean;
}

export const HostDefaultsContext =
  createContext<HostDefaultsContextValue | null>(null);

/** Whether the editor is editing a level of defaults rather than a host. */
export function useIsDefaultsEditor(): boolean {
  return useContext(HostDefaultsContext)?.mode === "defaults";
}

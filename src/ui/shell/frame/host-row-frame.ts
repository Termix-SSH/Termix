import { createContext, useContext } from "react";

/** What the frame tells each host row: is it open, and what to show. */
export interface HostRowFrame {
  /** How many tabs this host has open. */
  openCount: (hostId: string) => number;
  /** Goes back to the host's last tool. False when it has none open. */
  activate: (hostId: string) => boolean;
  /** Closes every tab of the host. */
  close: (hostId: string) => void;
  /** Close buttons on open hosts; off while the tab bar has them. */
  showClose: boolean;
  /** Mark open hosts in the tree. */
  openInTree: boolean;
  searchHostId?: string;
  /** The host whose tool is in front, marked so people know which one they use. */
  frontHostId?: string;
  osLogos: boolean;
  pluginBadges: boolean;
  /** A button at the row end that opens the host menu. */
  menuButton: boolean;
}

export const HostRowFrameContext = createContext<HostRowFrame | null>(null);

export function useHostRowFrame(): HostRowFrame | null {
  return useContext(HostRowFrameContext);
}

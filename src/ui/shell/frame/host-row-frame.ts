import { createContext, useContext, useSyncExternalStore } from "react";
import type { ShellStore } from "@/shell/controller/shell-store";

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

export type HostRowFrameStore = ShellStore<HostRowFrame>;

export const HostRowFrameContext = createContext<HostRowFrameStore | null>(
  null,
);

const noSubscription = () => () => {};

/** Everything of the frame that one row draws. */
function rowLook(frame: HostRowFrame, hostId: string): string {
  return [
    frame.openCount(hostId),
    frame.frontHostId === hostId,
    frame.searchHostId === hostId,
    frame.showClose,
    frame.openInTree,
    frame.osLogos,
    frame.pluginBadges,
    frame.menuButton,
  ].join();
}

/** The frame for one host's row, which redraws only when that row changes. */
export function useHostRowFrame(hostId: string): HostRowFrame | null {
  const store = useContext(HostRowFrameContext);
  const read = () => (store ? rowLook(store.get(), hostId) : "");
  useSyncExternalStore(store?.subscribe ?? noSubscription, read, read);
  return store?.get() ?? null;
}

import { type TerminalIcon } from "@/components/icons";
import { type TabType } from "@/types/ui-types";

/** One way to open a host, as the row and its menu draw it. */
export type HostRowEntry = {
  key: string;
  order: number;
  icon: typeof TerminalIcon;
  label: string;
  tabType?: TabType;
  /** Whether the row shows its own button for it. */
  tray: boolean;
  items?: { id: string; label: string; run: () => void }[];
  run: () => void;
};

import type { RefObject } from "react";
import type {
  HostClickBehavior,
  HostDensity,
  HostRowFields,
  HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import type { Host, TabType } from "@/types/ui-types";
import type { useSidebarSelection } from "./hooks/useSidebarSelection";
import type { FolderActions } from "./use-folder-actions";
import type { ReorderDrag } from "./use-reorder-drag";
import type { TreeMoves } from "./use-tree-moves";
import type { TreeOpenState } from "./use-tree-open-state";

export type OpenTab = (
  host: Host,
  type: TabType,
  options?: {
    data?: Record<string, unknown>;
    label?: string;
    forceNewTab?: boolean;
  },
) => void;

/**
 * What rows call. They read it through a ref: a memoized row keeps the
 * callbacks from its last draw, so those must not hold old values.
 */
export interface TreeHandlers {
  openTab: OpenTab;
  editHost: (host: Host) => void;
  shareHost?: (host: Host) => void;
  deleteHost: (host: Host) => void;
  duplicateHost: (host: Host) => void;
  startHostDrag: (hostId: string) => void;
  endDrag: () => void;
  drop: (targetKey: string, position: "before" | "after") => void;
  dropFolderInto: (target: string) => void;
  selection: ReturnType<typeof useSidebarSelection>;
  openState: TreeOpenState;
  folders: FolderActions;
  moves: TreeMoves;
}

interface TreeLook {
  density: HostDensity;
  trayTrigger: HostTrayTrigger;
  showTags: boolean;
  openOnDoubleClick: boolean;
  showFolderPaths: boolean;
  hostClickBehavior: HostClickBehavior;
  rowFields?: HostRowFields;
  rowActions: "essential" | "full";
  showResourceBars: boolean;
  showStatusStripes: boolean;
  striped: boolean;
}

/** What every row of one draw of the tree shares. */
export interface TreeView {
  handlers: RefObject<TreeHandlers>;
  look: TreeLook;
  query: string;
  arrangeMode: boolean;
  selectionMode: boolean;
  canShareHosts: boolean;
  draggedHostIds: string[] | null;
  drag: ReorderDrag;
  openState: TreeOpenState;
  selection: ReturnType<typeof useSidebarSelection>;
}

import { memo } from "react";
import type { Host, HostFolder } from "@/types/ui-types";
import { isSmartPath } from "../smart-folders";
import { FolderItem } from "./FolderItem/FolderItem";
import { HostItem } from "./HostItem/HostItem";
import { sameRowProps } from "./same-row-props";
import type { TreeView } from "./tree-context";
import { collectAllHosts, hostExpandKey } from "./visible-rows";

const TreeHostItem = memo(HostItem, sameRowProps);
const TreeFolderItem = memo(FolderItem, sameRowProps);

/** Where a row sits, for striping, the Tab key and screen readers. */
export interface RowPlace {
  index: number;
  depth: number;
  parentPath: string;
  tabIndex: number;
  setSize: number | undefined;
  posInSet: number;
}

export function FolderRow({
  folder,
  place,
  tree,
}: {
  folder: HostFolder;
  place: RowPlace;
  tree: TreeView;
}) {
  const { handlers, look, drag, arrangeMode } = tree;
  const path = folder.path ?? folder.name;
  const key = `folder:${path}`;
  return (
    <TreeFolderItem
      folder={folder}
      depth={place.depth}
      searching={!!tree.query}
      open={!!tree.query || tree.openState.openFolders.has(path)}
      onToggleFolder={(name) => handlers.current.openState.toggleFolder(name)}
      selectionMode={tree.selectionMode}
      selectedHostIds={tree.selection.selectedHostIds}
      onToggleSelectFolder={(target) =>
        handlers.current.selection.toggleSelectMany(
          collectAllHosts(target.children).map((host) => host.id),
        )
      }
      onManageFolder={(target) => handlers.current.folders.manage(target)}
      onDeleteFolder={(target) => handlers.current.folders.remove(target)}
      onOpenAllSessions={(target) => handlers.current.folders.openAll(target)}
      onShareFolder={(target) => handlers.current.folders.share(target)}
      onMoveHostsToFolder={(ids, target) =>
        void handlers.current.moves.moveHostsToFolder(ids, target)
      }
      onMoveFolderInto={
        arrangeMode && drag.dragged?.startsWith("folder:")
          ? (target) => handlers.current.dropFolderInto(target)
          : undefined
      }
      draggedHostIds={tree.draggedHostIds}
      stripeIndex={look.striped ? place.index : 0}
      showFolderPaths={look.showFolderPaths}
      arrangeMode={arrangeMode}
      isDragging={drag.dragged === key}
      tabIndex={place.tabIndex}
      setSize={place.setSize}
      posInSet={place.posInSet}
      onReorderDrop={(dragged, position) =>
        handlers.current.drop(dragged, position)
      }
      onFolderDragStart={(name) => drag.start(`folder:${name}`)}
      onFolderDragEnd={drag.end}
      reorderEdge={drag.hoverKey === key ? drag.hoverEdge : null}
      onReorderHoverChange={(edge) => drag.hover(key, edge)}
    />
  );
}

export function HostRow({
  host,
  place,
  tree,
}: {
  host: Host;
  place: RowPlace;
  tree: TreeView;
}) {
  const { handlers, look, drag, selection } = tree;
  // The same host can be listed in a smart folder too, so what is open is
  // kept per row. Dragging does nothing there: it is a filter.
  const slot = `${place.parentPath}>${host.id}`;
  const inSmart = isSmartPath(place.parentPath);
  const key = `host:${host.id}`;
  const expandKey = hostExpandKey(host);
  return (
    <TreeHostItem
      host={host}
      depth={place.depth}
      onOpenTab={(type, options) =>
        handlers.current.openTab(host, type, options)
      }
      onEditHost={() => handlers.current.editHost(host)}
      onShareHost={
        tree.canShareHosts
          ? () => handlers.current.shareHost?.(host)
          : undefined
      }
      onDelete={() => handlers.current.deleteHost(host)}
      onDuplicate={() => handlers.current.duplicateHost(host)}
      query={tree.query}
      stripeIndex={look.striped ? place.index : 0}
      selectionMode={tree.selectionMode}
      selected={selection.selectedHostIds.has(host.id)}
      onToggleSelect={() => handlers.current.selection.toggleSelect(host.id)}
      tabIndex={place.tabIndex}
      setSize={place.setSize}
      posInSet={place.posInSet}
      isMenuOpen={selection.openMenuHostId === slot}
      onMenuOpenChange={(open) =>
        selection.setOpenMenuHostId(open ? slot : null)
      }
      isTrayOpen={selection.openTrayHostId === slot}
      onTrayOpenChange={(open) =>
        selection.setOpenTrayHostId(open ? slot : null)
      }
      isHovered={selection.hoveredHostId === slot}
      onHoverChange={(hovered) =>
        selection.setHoveredHostId((current) => {
          if (hovered) return slot;
          return current === slot ? null : current;
        })
      }
      // Both arm at once: what it is dropped on decides whether this is a
      // reorder or a move.
      onDragStart={() => {
        drag.start(key);
        handlers.current.startHostDrag(host.id);
      }}
      onDragEnd={() => handlers.current.endDrag()}
      density={look.density}
      trayTrigger={look.trayTrigger}
      showTags={look.showTags}
      openOnDoubleClick={look.openOnDoubleClick}
      hostClickBehavior={look.hostClickBehavior}
      showResourceBars={look.showResourceBars}
      showStatusStripes={look.showStatusStripes}
      rowFields={look.rowFields}
      rowActions={look.rowActions}
      arrangeMode={tree.arrangeMode && !inSmart}
      isDragging={!inSmart && drag.dragged === key}
      onReorderDrop={(position) => handlers.current.drop(key, position)}
      isReorderHovered={!inSmart && drag.hoverKey === key}
      reorderHoverEdge={drag.hoverEdge}
      onReorderHoverChange={(edge) => drag.hover(key, edge)}
      isExpanded={!tree.openState.closedParents.has(expandKey)}
      onToggleExpand={
        host.childHosts?.length
          ? () => handlers.current.openState.toggleParent(expandKey)
          : undefined
      }
      draggedHostIds={inSmart ? null : tree.draggedHostIds}
      onDropChildHosts={(ids) =>
        void handlers.current.moves.moveHostsToParent(ids, host.id)
      }
    />
  );
}

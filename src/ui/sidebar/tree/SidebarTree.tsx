import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { useTabs, useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { EmptyState } from "@/components/empty-state";
import { ServerIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { useConfirm } from "@/components/surface/surface-hooks";
import { useAreaPreferences } from "@/contexts/ui-preferences";
import { requestBulkEdit } from "@/hosts/page-requests";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { lazyPart } from "@/lib/lazy-part";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import { deleteHosts } from "@/trash/delete";
import {
  type HostClickBehavior,
  type HostDensity,
  type HostRowFields,
  type HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import { type Host, type HostFolder } from "@/types/ui-types";
import { ReorderIndicator } from "../ReorderIndicator";
import { isSmartPath } from "../smart-folders";
import { useHostSpeedSearch } from "./hooks/useHostSpeedSearch";
import { useSidebarDragState } from "./hooks/useSidebarDragState";
import { useSidebarSelection } from "./hooks/useSidebarSelection";
import { useTreeFocus, type TreeRow } from "./hooks/useTreeFocus";
import { rootDropProps } from "./root-drop";
import { RowMovesContext } from "./row-moves-context";
import { SpeedSearchBar } from "./SpeedSearchBar";
import type { OpenTab, TreeHandlers, TreeView } from "./tree-context";
import { tickAcross, treeKeyHandler } from "./tree-keys";
import { FolderRow, HostRow, type RowPlace } from "./TreeRowSlot";
import { TreeSkeleton } from "./TreeSkeleton";
import { useFolderActions, type FolderActions } from "./use-folder-actions";
import { useReorderDrag } from "./use-reorder-drag";
import { useRowMoves } from "./use-row-moves";
import { useSpeedMatches } from "./use-speed-matches";
import { useTreeMoves } from "./use-tree-moves";
import { useTreeOpenState } from "./use-tree-open-state";
import { useTreeVirtualizer } from "./use-tree-virtualizer";
import {
  collectAllFolderPaths,
  collectAllHosts,
  collectVisibleRows,
  hostExpandKey,
  isFolder,
  isSmartFolder,
  rowKey,
  slotKey,
  type VirtualRow,
} from "./visible-rows";

const SelectionBar = lazyPart(() =>
  import("./SelectionBar").then((m) => m.SelectionBar),
);

const FolderMetadataDialog = lazyPart(() =>
  import("../FolderMetadataDialog").then((m) => m.FolderMetadataDialog),
);

export function SidebarTree({
  children,
  onOpenTab: openTab,
  onEditHost,
  onShareHost,
  onSmartFolder,
  query: externalQuery = "",
  selectionMode,
  onToggleSelectionMode,
  loading = false,
  arrangeLocked = true,
  density = "comfortable",
  trayTrigger = "hover",
  showTags = true,
  openOnDoubleClick = false,
  showFolderPaths = true,
  hostClickBehavior = "newTab",
  rowFields,
  striped = true,
}: {
  children: (Host | HostFolder)[];
  onOpenTab: OpenTab;
  onEditHost: (host: Host) => void;
  onShareHost?: (host: Host) => void;
  /** Edit or delete a smart folder, by its id. */
  onSmartFolder?: (id: number, action: "edit" | "delete") => void;
  query?: string;
  selectionMode: boolean;
  onToggleSelectionMode: () => void;
  loading?: boolean;
  /** When true, drag-to-rearrange is off entirely. Toggled from the panel header. */
  arrangeLocked?: boolean;
  density?: HostDensity;
  trayTrigger?: HostTrayTrigger;
  showTags?: boolean;
  openOnDoubleClick?: boolean;
  /** When false, nested folders hide the parent-path breadcrumb before their name. */
  showFolderPaths?: boolean;
  hostClickBehavior?: HostClickBehavior;
  rowFields?: HostRowFields;
  /** Shade every other row. */
  striped?: boolean;
}) {
  const { t } = useTranslation();
  const tabs = useTabs();
  const confirm = useConfirm();
  const rootRef = useRef<HTMLDivElement>(null);
  // Focus left on the clicked row sends the next keys to the host speed
  // search instead of the session that just opened.
  const onOpenTab: OpenTab = (...args) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && rootRef.current?.contains(active)) {
      active.blur();
    }
    openTab(...args);
  };
  const hostSettingPlugins = usePluginHostSections();
  // Knobs with no other owner come straight from the interface preset; the
  // ones above still come from the host sidebar preferences blob.
  const { showResourceBars, showStatusStripes, rowActions } =
    useAreaPreferences("hostList");
  const selection = useSidebarSelection();
  const { selectedHostIds, setSelectedHostIds } = selection;
  // Selection mode is also left from the panel's top bar, which cannot reach
  // the ticks kept here.
  useEffect(() => {
    if (!selectionMode) setSelectedHostIds(new Set());
  }, [selectionMode, setSelectedHostIds]);
  const { draggedHostIds, setDraggedHostIds, rootDragOver, setRootDragOver } =
    useSidebarDragState();
  const drag = useReorderDrag();
  // Gated on the lock alone. Unlocking also switches the panel to manual
  // sort, but that write lands separately.
  const arrangeMode = !arrangeLocked;

  const { allHosts, hostsById, allFolderPaths } = useMemo(() => {
    const hosts = collectAllHosts(children);
    return {
      allHosts: hosts,
      hostsById: new Map(hosts.map((host) => [host.id, host])),
      allFolderPaths: collectAllFolderPaths(children),
    };
  }, [children]);
  const openState = useTreeOpenState(children);
  const moves = useTreeMoves({ children, hostsById, allHosts });
  const folders = useFolderActions({ onSmartFolder, onOpenTab });

  const speedSearch = useHostSpeedSearch();
  const query = speedSearch.open
    ? speedSearch.text.trim().toLowerCase()
    : externalQuery;
  const { openFolders, closedParents } = openState;
  const visibleRows = useMemo(
    () =>
      collectVisibleRows(
        // Search finds each host where it lives, not again in a smart folder.
        query ? children.filter((child) => !isSmartFolder(child)) : children,
        query,
        openFolders,
        [],
        0,
        closedParents,
      ),
    [children, query, openFolders, closedParents],
  );

  const { list, virtualizer } = useTreeVirtualizer({
    rows: visibleRows,
    look: {
      density,
      trayTrigger,
      showTags,
      showAddress: rowFields?.showAddress ?? true,
      showResourceBars,
    },
    open: {
      trayHostId: selection.openTrayHostId,
      menuHostId: selection.openMenuHostId,
      hoveredHostId: selection.hoveredHostId,
      selectionMode,
    },
    revealed: openState.revealed,
  });

  const { places, treeRows } = useMemo(
    () => describeRows(visibleRows, !!query, openFolders, closedParents),
    [visibleRows, query, openFolders, closedParents],
  );

  const treeFocus = useTreeFocus({
    rows: treeRows,
    list,
    scrollTo: (index) => virtualizer.scrollToIndex(index, { align: "auto" }),
    // Search shows everything open.
    toggle: (index) => {
      if (!query) toggleRow(openState, visibleRows[index].item);
    },
    onMove: (from, to, shift) => {
      if (selectionMode && shift)
        setSelectedHostIds(tickAcross(visibleRows, selectedHostIds, from, to));
    },
  });
  const { rowMoves, moved } = useRowMoves({
    children,
    hostsById,
    moves,
    keepFocus: treeFocus.keep,
  });

  const onTreeKeyDown = treeKeyHandler({
    rows: visibleRows,
    arrangeMode,
    selectAll: selectionMode
      ? () => setSelectedHostIds(new Set(allHosts.map((host) => host.id)))
      : undefined,
    rowMoves,
    treeFocus,
  });

  const matches = useSpeedMatches({
    search: speedSearch,
    enabled: !selectionMode && !arrangeMode,
    rows: visibleRows,
    query,
    openFolders,
    list,
    virtualizer,
    focusKey: treeFocus.focusKey,
    openTab: onOpenTab,
    hostClickBehavior,
  });

  const endDrag = () => {
    setDraggedHostIds(null);
    drag.end();
  };
  const handlers: TreeHandlers = {
    openTab: onOpenTab,
    editHost: onEditHost,
    shareHost: onShareHost,
    deleteHost: (host) => void deleteHosts(confirm, [host]),
    // Cloning needs the whole host form, which stays out of the first load.
    duplicateHost: (host) =>
      void import("@/hosts/duplicate-host")
        .then((m) => m.duplicateHost(host, t))
        .catch(() => toast.error(t("hosts.failedToDuplicateHost"))),
    startHostDrag: (hostId) =>
      setDraggedHostIds(
        draggedWith(hostId, selectionMode ? selectedHostIds : undefined),
      ),
    endDrag,
    drop: (targetKey, position) => {
      const dragged = drag.dragged;
      drag.end();
      if (dragged) void moves.reorderDrop(dragged, targetKey, position);
    },
    dropFolderInto: (target) => {
      const dragged = drag.dragged;
      drag.end();
      if (dragged)
        void moves.moveFolderInto(dragged.slice("folder:".length), target);
    },
    selection,
    openState,
    folders,
    moves: {
      ...moves,
      moveHostsToFolder: (ids, folder) => {
        setDraggedHostIds(null);
        return moves.moveHostsToFolder(ids, folder);
      },
      moveHostsToParent: (ids, parentId) => {
        setDraggedHostIds(null);
        return moves.moveHostsToParent(ids, parentId);
      },
    },
  };
  const rowHandlers = useRef(handlers);
  useLayoutEffect(() => {
    rowHandlers.current = handlers;
  });

  if (loading) return <TreeSkeleton />;

  const view: TreeView = {
    handlers: rowHandlers,
    look: {
      density,
      trayTrigger,
      showTags,
      openOnDoubleClick,
      showFolderPaths,
      hostClickBehavior,
      rowFields,
      rowActions,
      showResourceBars,
      showStatusStripes,
      striped,
    },
    query,
    arrangeMode,
    selectionMode,
    canShareHosts: !!onShareHost,
    draggedHostIds,
    drag,
    openState,
    selection,
  };

  return (
    <RowMovesContext.Provider value={rowMoves}>
      <div
        ref={rootRef}
        className="relative flex flex-col flex-1 min-h-0"
        {...matches.boxProps}
      >
        {speedSearch.open && (
          <SpeedSearchBar search={speedSearch} matches={matches.count} />
        )}
        <div
          ref={list}
          {...boxRole(visibleRows.length > 0, selectionMode)}
          aria-label={t("hosts.speedSearchList")}
          onFocus={treeFocus.onFocus}
          onKeyDown={onTreeKeyDown}
          className={`flex-1 min-h-0 overflow-y-auto ${rootDragOver ? kit.ringFocus : ""}`}
          {...rootDropProps({
            hostIds: arrangeMode ? draggedHostIds : null,
            onOver: setRootDragOver,
            onDrop: (ids) => void handlers.moves.moveHostsToFolder(ids, ""),
          })}
        >
          {visibleRows.length === 0 ? (
            <NoRows searched={!!query} />
          ) : (
            <Rows
              rows={visibleRows}
              places={places}
              virtualizer={virtualizer}
              view={view}
              matchIndex={matches.activeIndex}
              activeKey={treeFocus.activeKey}
            />
          )}
        </div>

        {selectionMode && (
          <SelectionBar
            selectedHostIds={selectedHostIds}
            setSelectedHostIds={setSelectedHostIds}
            allHosts={allHosts}
            allFolderPaths={allFolderPaths}
            hostSettingPlugins={hostSettingPlugins}
            onMoveHostsToFolder={handlers.moves.moveHostsToFolder}
            onOpenTab={onOpenTab}
            onToggleSelectionMode={onToggleSelectionMode}
            onDelete={(hosts) => deleteHosts(confirm, hosts)}
            onBulkEdit={(hostIds) => {
              requestBulkEdit({ hostIds });
              tabs.openSingletonTab("hosts");
            }}
          />
        )}

        <FolderDialogView folders={folders} paths={allFolderPaths} />
        <span role="status" className="sr-only">
          {moved}
        </span>
      </div>
    </RowMovesContext.Provider>
  );
}

/**
 * One row is in the tab order, not the box around them. With no rows there is
 * no tree, and the box takes it.
 */
function boxRole(hasRows: boolean, selectionMode: boolean) {
  if (!hasRows) return { tabIndex: 0, role: "group" };
  return {
    tabIndex: -1,
    role: "tree",
    "aria-multiselectable": selectionMode || undefined,
  };
}

/** Opens or closes a folder or a host with sub hosts. */
function toggleRow(
  openState: ReturnType<typeof useTreeOpenState>,
  item: Host | HostFolder,
) {
  if (isFolder(item)) openState.toggleFolder(item.path ?? item.name);
  else openState.toggleParent(hostExpandKey(item));
}

/** A ticked host drags every ticked host along. */
function draggedWith(hostId: string, ticked: Set<string> | undefined) {
  return ticked?.has(hostId) ? [...ticked] : [hostId];
}

/** The folder create and edit dialog, when one is open. */
function FolderDialogView({
  folders,
  paths,
}: {
  folders: FolderActions;
  paths: string[];
}) {
  if (!folders.dialog) return null;
  const { mode, folder } = folders.dialog;
  return (
    <FolderMetadataDialog
      open
      mode={mode}
      initial={
        folder && {
          name: folder.name,
          color: folder.color,
          icon: folder.icon,
          credentialId: folder.credentialId,
          localOnly: folder.localOnly,
        }
      }
      existingPaths={paths}
      currentPath={folder && (folder.path ?? folder.name)}
      onOpenChange={(open) => !open && folders.close()}
      onSubmit={folders.save}
    />
  );
}

/**
 * Each row's place among the rows beside it, since only the rows in view are
 * drawn and screen readers cannot count them, and what the arrow keys need.
 */
function describeRows(
  rows: VirtualRow[],
  searching: boolean,
  openFolders: Set<string>,
  closedParents: Set<string>,
) {
  const totals = new Map<string, number>();
  const at = rows.map((row) => {
    const next = (totals.get(row.parentPath) ?? 0) + 1;
    totals.set(row.parentPath, next);
    return next;
  });
  const isOpen = (item: Host | HostFolder) => {
    if (isFolder(item))
      return searching || openFolders.has(item.path ?? item.name);
    return item.childHosts?.length
      ? !closedParents.has(hostExpandKey(item))
      : undefined;
  };
  const treeRows: TreeRow[] = rows.map((row) => ({
    key: slotKey(row),
    depth: row.depth,
    open: isOpen(row.item),
  }));
  return { places: { at, totals }, treeRows };
}

function NoRows({ searched }: { searched: boolean }) {
  const { t } = useTranslation();
  const policy = useHostPolicy();
  return (
    <EmptyState
      className="py-6"
      icon={ServerIcon}
      title={t(searched ? "hosts.noHostsMatchSearch" : "hosts.noHostsYet")}
      hint={searched ? undefined : t("hosts.noHostsYetHint")}
      action={
        searched || !policy.manualCreate ? undefined : (
          <AddButton
            onClick={() =>
              window.dispatchEvent(new CustomEvent("host-manager:add-host"))
            }
            label={t("hosts.addHost")}
          />
        )
      }
    />
  );
}

/** The rows in view, and the one line showing where a dragged row lands. */
function Rows({
  rows,
  places,
  virtualizer,
  view,
  matchIndex,
  activeKey,
}: {
  rows: VirtualRow[];
  places: ReturnType<typeof describeRows>["places"];
  virtualizer: ReturnType<typeof useTreeVirtualizer>["virtualizer"];
  view: TreeView;
  /** The row the speed search is on. */
  matchIndex: number | undefined;
  activeKey: string | null;
}) {
  const drawn = virtualizer.getVirtualItems();
  // The row Tab lands on: the last one used, or the first in view.
  const top = virtualizer.scrollOffset ?? 0;
  const tabStop = (
    drawn.find((item) => item.key === activeKey) ??
    drawn.find((item) => item.start >= top) ??
    drawn[0]
  )?.index;
  const lineTop = dropLineTop(rows, drawn, view);

  return (
    <div
      className="relative w-full"
      style={{ height: virtualizer.getTotalSize() }}
    >
      {lineTop !== null && <ReorderIndicator top={lineTop} />}
      {drawn.map((slot) => {
        const row = rows[slot.index];
        if (!row) return null;
        const place: RowPlace = {
          index: slot.index,
          depth: row.depth,
          parentPath: row.parentPath,
          tabIndex: slot.index === tabStop ? 0 : -1,
          setSize: places.totals.get(row.parentPath),
          posInSet: places.at[slot.index],
        };
        const matched = matchIndex === slot.index;
        return (
          <div
            key={slot.key}
            data-index={slot.index}
            ref={virtualizer.measureElement}
            data-speed-search-active={matched || undefined}
            className={`absolute top-0 inset-s-0 w-full ${matched ? `${kit.hoverFill} ${kit.ringFocus}` : ""}`}
            style={{ transform: `translateY(${slot.start}px)` }}
          >
            {isFolder(row.item) ? (
              <FolderRow folder={row.item} place={place} tree={view} />
            ) : (
              <HostRow host={row.item} place={place} tree={view} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Where the drop line goes, from the row's slot and not from the row itself:
 * a row whose tray opened would put it somewhere else.
 */
function dropLineTop(
  rows: VirtualRow[],
  drawn: { index: number; start: number; size: number }[],
  { arrangeMode, drag }: TreeView,
): number | null {
  if (!arrangeMode || !drag.hoverKey || !drag.hoverEdge) return null;
  const index = rows.findIndex(
    (row) => !isSmartPath(row.parentPath) && rowKey(row.item) === drag.hoverKey,
  );
  const slot = drawn.find((item) => item.index === index);
  if (!slot) return null;
  return drag.hoverEdge === "before" ? slot.start : slot.start + slot.size;
}

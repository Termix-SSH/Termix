import { useState } from "react";
import { useTranslation } from "@/app-api";
import {
  canArrangeHost,
  canOpenHostEditor,
  canShareHost,
} from "@/hosts/editor/host-permissions";
import {
  getStatusClasses,
  useStatusColorScheme,
} from "@/hooks/use-status-color-scheme";
import { rem } from "@/lib/rem";
import { enabledHostProtocols } from "@/registry/host-protocols";
import { useHostRowFrame } from "@/shell/frame/host-row-frame";
import type {
  HostClickBehavior,
  HostDensity,
  HostRowFields,
  HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import type { Host } from "@/types/ui-types";
import { hostMatchesQuery } from "../visible-rows";
import {
  rowClassName,
  rowContextMenu,
  rowPointerProps,
  rowTreeProps,
} from "./host-row-element";
import { hostMiddleClick } from "./host-row-middle-click";
import {
  DEFAULT_ROW_FIELDS,
  HOST_ITEM_DENSITY_TOKENS,
} from "./host-row-format";
import {
  spokenHostName,
  trayButtonClass,
  trayModeOf,
  trayState,
} from "./host-row-model";
import { ManageButtons, ToolButtons } from "./HostRowButtons";
import {
  ComfortableDetails,
  CompactActions,
  CompactDetails,
  CompactSpoken,
} from "./HostRowDetails";
import { HostRowMenu } from "./HostRowMenu";
import type { HostMenuCallbacks } from "./HostRowMenuItems";
import { DragHandle, RowBadges, RowLogo, TrayToggle } from "./HostRowParts";
import { HostRowNameLine } from "./HostRowNameLine";
import { useHostDialogs } from "./use-host-dialogs";
import { useHostRowActions, type OpenHostTab } from "./use-host-row-actions";
import { useHostRowDrag } from "./use-host-row-drag";
import { useHostRowStatus } from "./use-host-row-status";
import { useRowClicks } from "./use-row-clicks";

export interface HostItemProps extends HostMenuCallbacks {
  host: Host;
  onOpenTab: OpenHostTab;
  query?: string;
  stripeIndex?: number;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  isMenuOpen?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
  isTrayOpen?: boolean;
  onTrayOpenChange?: (open: boolean) => void;
  isHovered?: boolean;
  onHoverChange?: (hovered: boolean) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  /** Nesting level when rendered in a flattened virtual list. */
  depth?: number;
  density?: HostDensity;
  trayTrigger?: HostTrayTrigger;
  showTags?: boolean;
  /** Requires a double click to launch instead of a single click. */
  openOnDoubleClick?: boolean;
  /** What a click does when the host already has an open tab. */
  hostClickBehavior?: HostClickBehavior;
  /** Preset-driven: hides the CPU/RAM bars without changing density. */
  showResourceBars?: boolean;
  /** Preset-driven: hides the per-row status color stripe. */
  showStatusStripes?: boolean;
  rowFields?: HostRowFields;
  /** "essential" trims the row's management actions to the common few. */
  rowActions?: "essential" | "full";
  /** When true (rearranging unlocked), the row can be dragged: its edges
   * become reorder drop zones and its middle accepts a nest/move drop. */
  arrangeMode?: boolean;
  /** True while this row is the one being dragged, for the ghost styling. */
  isDragging?: boolean;
  onReorderDrop?: (position: "before" | "after") => void;
  /** Whether THIS row is the current reorder drop target -- lifted to a
   * single piece of state in the parent tree so only one row can ever show
   * the drop-indicator bar at a time, instead of each row tracking its own
   * hover state (which could get stuck showing a stale bar when dragleave
   * didn't fire cleanly, e.g. jumping directly from one virtualized row to
   * another). */
  isReorderHovered?: boolean;
  reorderHoverEdge?: "before" | "after" | null;
  onReorderHoverChange?: (edge: "before" | "after" | null) => void;
  /** Whether this host's sub-host children are currently shown. */
  isExpanded?: boolean;
  /** Present only when this host has sub-hosts nested under it. */
  onToggleExpand?: () => void;
  /** ids of the host(s) currently being dragged, if any -- mirrors FolderItem's drop-target wiring. */
  draggedHostIds?: string[] | null;
  /** Present when this row can accept a dragged host/selection to become its parent. */
  onDropChildHosts?: (hostIds: string[]) => void;
  /** Set by the tree: the row and its buttons are in the tab order at 0. */
  tabIndex?: number;
  /** Where the row is among the rows beside it, for screen readers. */
  setSize?: number;
  posInSet?: number;
}

const DEFAULTS = {
  query: "",
  stripeIndex: 0,
  selectionMode: false,
  selected: false,
  isMenuOpen: false,
  isTrayOpen: false,
  isHovered: false,
  depth: 0,
  density: "comfortable" as HostDensity,
  trayTrigger: "hover" as HostTrayTrigger,
  showTags: true,
  openOnDoubleClick: false,
  hostClickBehavior: "newTab" as HostClickBehavior,
  showResourceBars: true,
  showStatusStripes: true,
  rowFields: DEFAULT_ROW_FIELDS,
  rowActions: "full" as "essential" | "full",
  arrangeMode: false,
  isDragging: false,
  isReorderHovered: false,
  reorderHoverEdge: null as "before" | "after" | null,
  isExpanded: false,
  draggedHostIds: null as string[] | null,
};

type RowProps = HostItemProps & typeof DEFAULTS;

const isTouchOnlyDevice = () =>
  typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;

/** Where a right click or the menu button opens the row's menu. */
function useMenuPosition(onMenuOpenChange?: (open: boolean) => void) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(
    null,
  );
  return {
    position,
    clear: () => setPosition(null),
    openAt: (next: { x: number; y: number }) => {
      setPosition(next);
      onMenuOpenChange?.(true);
    },
  };
}

/** What the shell around the list says about this host's row. */
function useRowFrameFacts(hostId: string) {
  const frame = useHostRowFrame(hostId);
  const openCount = frame?.openCount(hostId) ?? 0;
  const searched = frame?.searchHostId === hostId;
  return {
    frame,
    searched,
    inFront: openCount > 0 && frame?.frontHostId === hostId,
    // An open host's name takes the accent color; the row draws no dots.
    markOpen: openCount > 0 && !!frame?.openInTree && !searched,
    showOsLogo: frame?.osLogos ?? true,
  };
}

/** Dragging the row to sort, nest or move it. */
function useRowArrange(props: RowProps, touch: boolean) {
  const canMove =
    props.arrangeMode && !props.selectionMode && canArrangeHost(props.host);
  const canDrag = canMove && !touch;
  const drag = useHostRowDrag({
    hostId: props.host.id,
    canDrag,
    arrangeMode: props.arrangeMode,
    draggedHostIds: props.draggedHostIds,
    onDropChildHosts: props.onDropChildHosts,
    onReorderDrop: props.onReorderDrop,
    reorderEdge: props.isReorderHovered ? props.reorderHoverEdge : null,
    onReorderHoverChange: props.onReorderHoverChange,
    onDragStart: props.onDragStart,
    onDragEnd: props.onDragEnd,
  });
  return { canMove, canDrag, ...drag };
}

/** Everything a row reads from hooks before it can draw. */
function useHostRowState(props: RowProps) {
  const { host, selectionMode, isTrayOpen } = props;
  const facts = useRowFrameFacts(host.id);
  const status = useHostRowStatus(host);
  const row = useHostRowActions(host, {
    onOpenTab: props.onOpenTab,
    hostClickBehavior: props.hostClickBehavior,
  });
  const dialogs = useHostDialogs(host);
  const menu = useMenuPosition(props.onMenuOpenChange);
  const touch = isTouchOnlyDevice();
  const mode = trayModeOf({
    framed: !!facts.frame,
    touch,
    trigger: props.trayTrigger,
  });
  const arrange = useRowArrange(props, touch);
  const clicks = useRowClicks({
    selectionMode,
    onToggleSelect: props.onToggleSelect,
    touch,
    wantsTray: !row.pageOnly && enabledHostProtocols(host).length > 1,
    toggleTray: () => props.onTrayOpenChange?.(!isTrayOpen),
    openDefault: row.openDefault,
    openOnDoubleClick: props.openOnDoubleClick,
    hostClickBehavior: props.hostClickBehavior,
  });
  // Offline hosts fade, like layout A; there is no separate status dot.
  const dimmed =
    status.checksOn && status.availability === "offline" && !facts.markOpen;
  return {
    facts,
    status,
    row,
    dialogs,
    menu,
    touch,
    mode,
    arrange,
    clicks,
    dimmed,
  };
}

type RowState = ReturnType<typeof useHostRowState>;

/** The tool and manage buttons, in the shape each density places them. */
function rowTrayParts(props: RowProps, state: RowState) {
  const { host, selectionMode, isMenuOpen, isTrayOpen, tabIndex } = props;
  const { row, menu, mode, dialogs } = state;
  const compact = props.density === "compact";
  const buttonClass = trayButtonClass(compact);
  const entries = row.pageOnly ? [] : row.entries.filter((entry) => entry.tray);
  const tray = trayState({
    mode,
    isTrayOpen,
    isMenuOpen,
    fromRightClick: !!menu.position,
    isHovered: props.isHovered,
    selectionMode,
  });

  const tools = (
    <ToolButtons
      entries={entries}
      tabIndex={tabIndex}
      className={buttonClass}
    />
  );
  const manage = (
    <>
      <ManageButtons
        host={host}
        essential={props.rowActions === "essential"}
        onEdit={canOpenHostEditor(host) ? props.onEditHost : undefined}
        onShare={canShareHost(host) ? props.onShareHost : undefined}
        tabIndex={tabIndex}
        className={buttonClass}
      />
      <HostRowMenu
        host={host}
        row={row}
        open={isMenuOpen}
        onOpenChange={props.onMenuOpenChange}
        position={menu.position}
        onClearPosition={menu.clear}
        triggerClass={buttonClass}
        onDialog={dialogs.show}
        onEditHost={props.onEditHost}
        onShareHost={props.onShareHost}
        onDuplicate={props.onDuplicate}
        onDelete={props.onDelete}
      />
    </>
  );
  const toggle = !selectionMode &&
    (mode === "click" || mode === "actionsOnly") && (
      <TrayToggle
        open={isTrayOpen}
        onToggle={() => props.onTrayOpenChange?.(!isTrayOpen)}
        tabIndex={tabIndex}
      />
    );
  const compactActions = compact && !selectionMode && (
    <CompactActions
      mode={mode}
      open={tray.open}
      tools={tools}
      manage={manage}
      toggle={toggle}
    />
  );
  return {
    tools,
    manage,
    toggle,
    compactActions,
    shown: tray.shown,
    hasTools: entries.length > 0,
  };
}

/** The name line and, under it, what this density shows about the host. */
function HostRowBody({ props, state }: { props: RowProps; state: RowState }) {
  const { host, selectionMode, density, rowFields } = props;
  const { facts, status, mode, arrange, menu, dimmed } = state;
  const compact = density === "compact";
  const tokens = HOST_ITEM_DENSITY_TOKENS[density];
  const tray = rowTrayParts(props, state);
  const badges = (
    <RowBadges
      host={host}
      showBadges={rowFields.showBadges}
      showSharedBadge={rowFields.showSharedBadge}
    />
  );
  // With no address or tags to show, a compact row fits on one line.
  const oneLine =
    compact &&
    !rowFields.showAddress &&
    !(props.showTags && !!host.tags?.length);

  return (
    <div
      // On touch both lines of a compact row end in a 24px button.
      className={`flex flex-col flex-1 min-w-0 ${tokens.rowPadding} ${compact ? "pointer-coarse:gap-2" : "gap-1"}`}
    >
      <HostRowNameLine
        host={host}
        compact={compact}
        textSize={tokens.nameTextSize}
        rowFields={rowFields}
        status={status}
        selectionMode={selectionMode}
        selected={props.selected}
        showOsLogo={facts.showOsLogo}
        markOpen={facts.markOpen}
        dimmed={dimmed}
        menuOpen={props.isMenuOpen}
        expanded={props.isExpanded}
        onToggleExpand={props.onToggleExpand}
        canMove={arrange.canMove}
        tabIndex={props.tabIndex}
        onOpenMenu={menu.openAt}
      >
        {!compact && badges}
        {!compact && tray.toggle}
        {oneLine && (
          <>
            <CompactSpoken host={host} />
            {badges}
            {tray.compactActions}
          </>
        )}
      </HostRowNameLine>

      {compact && !oneLine && (
        <CompactDetails
          host={host}
          rowFields={rowFields}
          showTags={props.showTags}
          badges={badges}
          actions={tray.compactActions}
        />
      )}

      {!compact && (
        <ComfortableDetails
          host={host}
          rowFields={rowFields}
          showTags={props.showTags}
          showAddress={tokens.showAddressRow && rowFields.showAddress}
          showResources={
            tokens.showResourceRow &&
            props.showResourceBars &&
            status.availability === "online"
          }
          selectionMode={selectionMode}
          mode={mode}
          trayOpen={props.isTrayOpen}
          trayShown={tray.shown}
          hasTools={tray.hasTools}
          tools={tray.tools}
          manage={tray.manage}
        />
      )}
    </div>
  );
}

export function HostItem(given: HostItemProps) {
  const props: RowProps = { ...DEFAULTS, ...given };
  const { host, selectionMode } = props;
  const { t } = useTranslation();
  const state = useHostRowState(props);
  const { facts, status, row, menu, touch, arrange, dimmed } = state;
  const statusScheme = useStatusColorScheme();

  if (props.query && !hostMatchesQuery(host, props.query)) return null;

  const compact = props.density === "compact";
  return (
    <>
      <div
        {...arrange.dragProps}
        {...rowPointerProps({
          hostId: host.id,
          action: row.click.action,
          actions: row.availableActions,
          onHoverChange: props.onHoverChange,
        })}
        {...rowTreeProps({
          hostId: host.id,
          depth: props.depth,
          tabIndex: props.tabIndex,
          setSize: props.setSize,
          posInSet: props.posInSet,
          expandable: !!props.onToggleExpand,
          expanded: props.isExpanded,
          selectionMode,
          selected: props.selected,
          current: facts.inFront,
          label: spokenHostName({
            host,
            rowFields: props.rowFields,
            showTags: props.showTags,
            status: status.availability,
            checksOff: status.checksOff,
            t,
          }),
        })}
        style={
          props.depth > 0 ? { paddingLeft: rem(props.depth * 12) } : undefined
        }
        onContextMenu={rowContextMenu(
          selectionMode || props.arrangeMode,
          menu.openAt,
        )}
        className={rowClassName({
          striped: props.stripeIndex % 2 === 1,
          inFront: facts.inFront,
          searched: facts.searched,
          selected: props.selected,
          menuOpen: props.isMenuOpen,
          canDrag: arrange.canDrag,
          nestTarget: arrange.parentDragOver,
          dragging: props.isDragging,
        })}
        {...hostMiddleClick({
          hostId: host.id,
          frame: facts.frame,
          selectionMode,
          isTouchOnly: touch,
          openNew: () => row.openDefault({ forceNewTab: true }),
        })}
        {...state.clicks}
      >
        {props.showStatusStripes && (
          <div
            data-locking={status.locking}
            className={`host-status-stripe w-1 shrink-0 ${getStatusClasses(status.availability, statusScheme, "stripe", status.availability === "unknown")}`}
          />
        )}
        {arrange.canDrag && <DragHandle />}
        {!compact && facts.showOsLogo && (
          <RowLogo host={host} large dimmed={dimmed} />
        )}
        <HostRowBody props={props} state={state} />
      </div>
      {/* Outside the row: a dialog's clicks must not reach it. */}
      {state.dialogs.element}
    </>
  );
}

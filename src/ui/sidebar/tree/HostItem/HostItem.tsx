import { useEndSide } from "@/i18n/direction";
import { RowEndButton } from "@/components/frame-kit";
import { ColorMark } from "@/components/color-mark";
import { CarefulMark } from "@/components/careful-mark";
import { useHostColor } from "../../host-colors";
import { HostLeadingIcon as LeadingIcon } from "@/sidebar/HostLeadingIcon";
import {
  actionOrder,
  defaultConnectAction,
  hostActionsFor,
  hostBadgesFor,
  hostMenuItemsFor,
  hostStatusIndicatorsFor,
  useHostActions,
  useHostBadges,
  useHostContextMenuItems,
  useHostStatusIndicators,
  type HostActionDef,
} from "@/registry/host-contributions";
import { rem } from "@/lib/rem";
import {
  enabledHostProtocols,
  passwordCopyProtocol,
} from "@/registry/host-protocols";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { getHostPassword } from "@/api/credentials-api";
import { type Host, type TabType } from "@/types/ui-types";
import {
  type HostDensity,
  type HostClickBehavior,
  type HostRowFields,
  type HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import { type AuthOverrideProtocol } from "@/types/auth-protocols";
import {
  useStatusColorScheme,
  getStatusClasses,
} from "@/hooks/use-status-color-scheme";
import { useServerStatusMeta } from "@/lib/server-status";
import { useHostStatus } from "@/lib/server-status";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/tooltip";
import { markTabSurfaceUsed, preloadTabSurface } from "@/shell/tabUtils";
import {
  getPreferredHostAction,
  recordHostActionPreference,
} from "@/lib/local-adaptive-preferences";
import { HostDataItems } from "@/components/data-view/DataSlot";
import { shell } from "@/registry/shell-bridge";
import { type TabShellCallbacks } from "@/registry/tab-registry";
import { useSplitTargets } from "@/shell/split/split-targets";
import { usePluginUiPreferences, useTranslation } from "@/app-api";
import {
  HOST_PAGE_TAB,
  hostToolsMode,
  openInHostPage,
  opensInHostPage,
  showsInBar,
  useBarActions,
  useHostRowPrefs,
} from "../host-bar-actions";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import {
  ChevronRightIcon,
  GrabberIcon,
  KeyIcon,
  LockIcon,
  PencilIcon,
  PeopleIcon,
  PinIcon,
  ServerIcon,
  ShareAndroidIcon,
  TerminalIcon,
  ThreeBarsIcon,
  XIcon,
} from "@/components/icons";
import { toast } from "sonner";
import {
  canArrangeHost,
  canDeleteHost,
  canOpenHostEditor,
  canOverrideHostAuth,
  canShareHost,
  authOverrideProtocols as listAuthOverrideProtocols,
} from "@/hosts/editor/host-permissions";
import { hostMatchesQuery } from "../visible-rows";
import { pluginIcon } from "@/shell/plugin-icon-component";
import { useHostRowFrame } from "@/shell/frame/host-row-frame";
import { HostRowMenu, RowEntryItems } from "./HostRowMenu";
import { RowMoveMenu } from "../RowMoveMenu";
import { HostResourceBars } from "./HostResourceBars";
import { useHostRowDrag } from "./use-host-row-drag";
import { type HostRowEntry } from "./host-row-entry";
import { hostMiddleClick } from "./host-row-middle-click";
import {
  DEFAULT_ROW_FIELDS,
  DOUBLE_CLICK_WINDOW_MS,
  HOST_ITEM_DENSITY_TOKENS,
  buildStatusTooltip,
  canCopyHostPassword,
  canCopyHostSudoPassword,
  formatHostAddress,
  statusCheckEnabled,
  writeClipboardText,
} from "./host-row-format";

import { kit } from "@/components/kit-looks";
import { CheckboxMark } from "@/components/checkbox";
import { lazyPart } from "@/lib/lazy-part";

const HostAuthOverrideModal = lazyPart(() =>
  import("@/sidebar/HostAuthOverrideModal").then(
    (m) => m.HostAuthOverrideModal,
  ),
);

const SaveTemplateDialog = lazyPart(() =>
  import("@/hosts/templates/SaveTemplateDialog").then(
    (m) => m.SaveTemplateDialog,
  ),
);
function TemplateDialog({
  open,
  host,
  onClose,
}: {
  open: boolean;
  host: Host;
  onClose: () => void;
}) {
  return open && <SaveTemplateDialog host={host} onClose={onClose} />;
}
const HostLinkDialog = lazyPart(() =>
  import("@/hosts/link/HostLinkDialog").then((m) => m.HostLinkDialog),
);

export function HostItem({
  host,
  menuAnchor,
  onOpenTab,
  onEditHost: onEditHostProp,
  onShareHost: onShareHostProp,
  onDelete,
  onDuplicate,
  query = "",
  stripeIndex = 0,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  isMenuOpen = false,
  onMenuOpenChange,
  isTrayOpen = false,
  onTrayOpenChange,
  isHovered = false,
  onHoverChange,
  onDragStart,
  onDragEnd,
  depth = 0,
  density = "comfortable",
  trayTrigger = "hover",
  showTags = true,
  openOnDoubleClick = false,
  hostClickBehavior = "newTab",
  showResourceBars = true,
  showStatusStripes = true,
  rowFields = DEFAULT_ROW_FIELDS,
  rowActions = "full",
  arrangeMode = false,
  isDragging = false,
  onReorderDrop,
  isReorderHovered = false,
  reorderHoverEdge = null,
  onReorderHoverChange,
  isExpanded = false,
  onToggleExpand,
  draggedHostIds = null,
  onDropChildHosts,
  tabIndex,
  setSize,
  posInSet,
}: {
  host: Host;
  menuAnchor?: { x: number; y: number };
  onOpenTab: (
    type: TabType,
    options?: {
      data?: Record<string, unknown>;
      label?: string;
      forceNewTab?: boolean;
    },
  ) => void;
  onEditHost?: () => void;
  onShareHost?: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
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
}) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  // Shared hosts expose actions matching the recipient's permission level.
  const onEditHost = canOpenHostEditor(host) ? onEditHostProp : undefined;
  const onShareHost = canShareHost(host) ? onShareHostProp : undefined;
  const allowDelete = canDeleteHost(host);
  const allHostActions = useHostActions();
  const pluginActions = hostActionsFor(allHostActions, host);
  const barActions = useBarActions();
  const rowPrefs = useHostRowPrefs(String(host.id));
  const layoutPrefs = usePluginUiPreferences<{
    hostTools?: string;
    clickAction?: string;
  }>();
  const frame = useHostRowFrame();
  const openCount = frame?.openCount(host.id) ?? 0;
  const inFront = openCount > 0 && frame?.frontHostId === host.id;
  // An open host's name takes the accent color; the row draws no dots.
  const markOpen =
    openCount > 0 && !!frame?.openInTree && frame.searchHostId !== host.id;
  const showOsLogo = frame?.osLogos ?? true;
  const showPluginBadges = frame?.pluginBadges ?? true;
  const badges = hostBadgesFor(useHostBadges(), host);
  const statusIndicators = hostStatusIndicatorsFor(
    useHostStatusIndicators(),
    host,
  );
  const pluginMenuItems = hostMenuItemsFor(useHostContextMenuItems(), host);
  const splitTargets = useSplitTargets();
  const statusScheme = useStatusColorScheme();
  const checksOff = useServerStatusMeta().statusChecksOff;
  const statusCheckOn = statusCheckEnabled(host) && !checksOff;
  // Per-host subscription, so a poll only re-renders rows that flipped.
  const availability =
    useHostStatus(Number(host.id), statusCheckOn) ?? "offline";
  const statusLoading = availability === "unknown";
  const isOnline = availability === "online";
  // Offline hosts fade, like layout A; there is no separate status dot.
  const dimmed = statusCheckOn && availability === "offline" && !markOpen;
  const previousAvailability = useRef(availability);
  const [statusLocking, setStatusLocking] = useState(false);
  const color = useHostColor(host.id);

  useEffect(() => {
    const justCameOnline =
      previousAvailability.current !== "online" && availability === "online";
    previousAvailability.current = availability;
    if (!justCameOnline) return;

    setStatusLocking(true);
    const timeout = window.setTimeout(() => setStatusLocking(false), 400);
    return () => window.clearTimeout(timeout);
  }, [availability]);
  const isTouchOnly =
    typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;
  // The new shell's tool row holds the tools, so its rows keep no tool tray.
  // Touch keeps the tray: it has no hover or right click to reach the menu.
  const noTray = !!frame && !isTouchOnly;
  const alwaysShowTray = !noTray && trayTrigger === "always";
  const actionsOnly = !noTray && trayTrigger === "actionsOnly";
  const shouldUseClickTray =
    !noTray &&
    !alwaysShowTray &&
    !actionsOnly &&
    (trayTrigger === "click" || isTouchOnly);
  const showPasswordCopy = !host.isShared && canCopyHostPassword(host);
  const showSudoPasswordCopy = !host.isShared && canCopyHostSudoPassword(host);
  const authOverrideProtocols = listAuthOverrideProtocols().filter((protocol) =>
    canOverrideHostAuth(host, protocol),
  );
  const [authOverrideProtocol, setAuthOverrideProtocol] =
    useState<AuthOverrideProtocol | null>(null);
  const [showLink, setShowLink] = useState(false);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [contextMenuPosition, setContextMenuPosition] = useState<{
    x: number;
    y: number;
  } | null>(null);

  // Density decides the base shape; the preset can only take rows away, never
  // add them, so a row's real height stays <= the virtualizer's fixed estimate.
  const densityTokens = HOST_ITEM_DENSITY_TOKENS[density];
  const tokens = {
    ...densityTokens,
    showAddressRow: densityTokens.showAddressRow && rowFields.showAddress,
    showResourceRow: densityTokens.showResourceRow && showResourceBars,
  };
  const isCompact = density === "compact";
  const focusExistingTab = hostClickBehavior !== "newTab";
  const doubleClickOpensNew =
    hostClickBehavior === "focusExistingDoubleClickNew";
  // In double click mode a single click waits out the double click window,
  // so a double click doesn't also switch to (or open) a tab first.
  const singleClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (singleClickTimer.current) clearTimeout(singleClickTimer.current);
    },
    [],
  );
  const reorderEdge = isReorderHovered ? reorderHoverEdge : null;
  const canMove = arrangeMode && !selectionMode && canArrangeHost(host);
  const canDrag = canMove && !isTouchOnly;
  const { parentDragOver, dragProps } = useHostRowDrag({
    hostId: host.id,
    canDrag,
    arrangeMode,
    draggedHostIds,
    onDropChildHosts,
    onReorderDrop,
    reorderEdge,
    onReorderHoverChange,
    onDragStart,
    onDragEnd,
  });

  async function handleCopyPassword(
    e: MouseEvent,
    field: "password" | "sudoPassword",
  ) {
    e.stopPropagation();
    try {
      const password = await getHostPassword(
        Number(host.id),
        field,
        field === "password" ? passwordCopyProtocol(host) : undefined,
      );
      if (!password) {
        toast.error(t("nav.failedToCopyPassword"));
        return;
      }
      await writeClipboardText(password, { secret: true });
      toast.success(t("nav.passwordCopied"));
    } catch {
      toast.error(t("nav.failedToCopyPassword"));
    }
  }

  function copyText(value: string) {
    writeClipboardText(value).then(
      () => toast.success(t("hosts.copiedToClipboard")),
      () => toast.error(t("common.copyFailed")),
    );
  }

  const copyLinkActions = pluginActions.filter((action) => action.copyUrlView);

  if (query && !hostMatchesQuery(host, query)) return null;

  const depthStyle =
    depth > 0 ? ({ paddingLeft: rem(depth * 12) } as const) : undefined;

  const trayButtonClass = `flex items-center justify-center ${isCompact ? "size-4" : "size-6"} rounded-control text-fg-dim hover:text-fg ${kit.hover}`;

  const availableActions: TabType[] = pluginActions.flatMap((action) =>
    action.tabType ? [action.tabType] : [],
  );
  const hasHostPage = availableActions.includes(HOST_PAGE_TAB);
  // Opt in: tools open inside the host page instead of their own tabs, or the
  // host page is the only way in and the row keeps no connect buttons.
  const toolsMode = hasHostPage
    ? hostToolsMode(layoutPrefs.values.hostTools)
    : "tab";
  const toolsInPage = toolsMode !== "tab";
  const pageOnly = toolsMode === "only";
  // The first way to connect, used when no click action is picked or the
  // picked one does not apply here. Empty when nothing can connect.
  const connectAction: TabType = pageOnly
    ? HOST_PAGE_TAB
    : (defaultConnectAction(allHostActions, host)?.tabType ?? "");
  const openHostTab = (
    type: TabType,
    options?: {
      data?: Record<string, unknown>;
      label?: string;
      forceNewTab?: boolean;
    },
  ) => {
    if (!type) return;
    markTabSurfaceUsed(type);
    recordHostActionPreference(host.id, type);
    onOpenTab(type, {
      ...options,
      forceNewTab: options?.forceNewTab ?? !focusExistingTab,
    });
  };

  // A plugin action opening a tab goes through this row, so it gets the same
  // focus-existing and preference handling as a core one.
  const rowShell: TabShellCallbacks = {
    ...shell,
    openTab: (_host, type, options) => openHostTab(type, options),
  };

  const openToolInPage = (type: TabType, section: string) => {
    markTabSurfaceUsed(HOST_PAGE_TAB);
    recordHostActionPreference(host.id, type);
    void openInHostPage(host, section).then((handled) => {
      if (!handled) openHostTab(type);
    });
  };

  const runPluginAction = (action: HostActionDef) => {
    if (action.run) action.run(host, rowShell);
    else if (toolsInPage && action.tabType === HOST_PAGE_TAB)
      openToolInPage(HOST_PAGE_TAB, "overview");
    else if (toolsInPage && opensInHostPage(action))
      openToolInPage(action.tabType!, action.tabType!);
    else if (action.tabType) openHostTab(action.tabType);
  };

  /** Plugin actions in row order. */
  const rowEntries: HostRowEntry[] = [
    ...pluginActions.map((action) => {
      const items = action.items?.(host);
      return {
        key: action.id,
        order: actionOrder(action),
        icon: action.icon as typeof TerminalIcon,
        label: action.label?.(host) ?? t(action.titleKey),
        tabType: action.tabType,
        tray: showsInBar(barActions, action, rowPrefs?.bar),
        items:
          items && items.length > 1
            ? items.map((item) => ({
                id: item.id,
                label: item.label,
                run: () => item.run(host, rowShell),
              }))
            : undefined,
        run: () =>
          items && items.length === 1
            ? items[0].run(host, rowShell)
            : runPluginAction(action),
      };
    }),
  ].sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
  const trayEntries = pageOnly ? [] : rowEntries.filter((entry) => entry.tray);

  // What a click runs: this host's pick, then the default pick, then the
  // first way to connect. Host page only mode always opens the page.
  const clickable = rowEntries.filter((entry) => !entry.items);
  const hostPageEntry = clickable.find(
    (entry) => entry.tabType === HOST_PAGE_TAB,
  );
  const pickFrom = (id: string | undefined) =>
    id ? clickable.find((entry) => entry.key === id) : undefined;
  const defaultClick =
    pickFrom(layoutPrefs.values.clickAction) ??
    (hostClickBehavior === "hostPage" ? hostPageEntry : undefined);
  const clickEntry = pageOnly
    ? undefined
    : (pickFrom(rowPrefs?.click) ?? defaultClick);
  const defaultAction: TabType = clickEntry
    ? (clickEntry.tabType ?? "")
    : connectAction;
  const defaultClickLabel =
    defaultClick?.label ??
    clickable.find((entry) => entry.tabType === connectAction)?.label ??
    "";

  /** What a click on the row opens. Host page only mode reuses an open page. */
  const openDefault = (options?: { forceNewTab?: boolean }) => {
    // An open host goes back to the tool it was last on.
    if (!options?.forceNewTab && frame?.activate(host.id)) return;
    if (pageOnly && !options?.forceNewTab) {
      openToolInPage(HOST_PAGE_TAB, "overview");
      return;
    }
    if (clickEntry) {
      if (options?.forceNewTab && clickEntry.tabType) {
        openHostTab(clickEntry.tabType, options);
      } else {
        clickEntry.run();
      }
      return;
    }
    openHostTab(connectAction, options);
  };

  // The menu leads with three ways to open the host: the row's own buttons
  // first, then the rest in order. Everything else is under More tools.
  const menuEntries = pageOnly
    ? rowEntries.filter((entry) => !entry.tabType)
    : rowEntries;
  const menuTopEntries = [
    ...menuEntries.filter((entry) => entry.tray),
    ...menuEntries.filter((entry) => !entry.tray),
  ].slice(0, 3);
  const menuRestEntries = menuEntries.filter(
    (entry) => !menuTopEntries.includes(entry),
  );

  const connectionButtons = (
    <>
      {trayEntries.map((entry, index) => {
        const Icon = pluginIcon(entry.icon);
        // A thin rule between host tools and the other ways to connect.
        const separator =
          index > 0 &&
          trayEntries[index - 1].order < 100 &&
          entry.order >= 100 ? (
            <div
              key={`${entry.key}-separator`}
              className={`w-1 h-icon mx-0 shrink-0 ${kit.hoverFill}`}
            />
          ) : null;
        const button = entry.items ? (
          <DropdownMenu key={entry.key}>
            <DropdownMenuTrigger asChild>
              <button
                tabIndex={tabIndex}
                title={entry.label}
                onClick={(e) => e.stopPropagation()}
                className={trayButtonClass}
              >
                <Icon className="size-icon" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <RowEntryItems icon={entry.icon} items={entry.items} />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <button
            key={entry.key}
            tabIndex={tabIndex}
            title={entry.label}
            onPointerEnter={() =>
              entry.tabType && preloadTabSurface(entry.tabType)
            }
            onFocus={() => entry.tabType && preloadTabSurface(entry.tabType)}
            onClick={(e) => {
              e.stopPropagation();
              entry.run();
            }}
            className={trayButtonClass}
          >
            <Icon className="size-icon" />
          </button>
        );
        return separator ? [separator, button] : button;
      })}
    </>
  );

  // "essential" only trims buttons that the overflow menu also offers, so no
  // action becomes unreachable.
  const essentialActions = rowActions === "essential";

  const position = menuAnchor ?? contextMenuPosition;
  const rowMenu = (
    <HostRowMenu
      host={host}
      isMenuOpen={isMenuOpen}
      onMenuOpenChange={onMenuOpenChange}
      position={position}
      setContextMenuPosition={setContextMenuPosition}
      trayButtonClass={trayButtonClass}
      menuTopEntries={menuTopEntries}
      menuRestEntries={menuRestEntries}
      clickable={clickable}
      pickedClick={pickFrom(rowPrefs?.click)?.key ?? ""}
      defaultClickLabel={defaultClickLabel}
      defaultAction={defaultAction}
      pageOnly={pageOnly}
      focusExistingTab={focusExistingTab}
      splitTargets={splitTargets}
      rowShell={rowShell}
      openDefault={openDefault}
      pluginMenuItems={pluginMenuItems}
      authOverrideProtocols={authOverrideProtocols}
      setAuthOverrideProtocol={setAuthOverrideProtocol}
      copyLinkActions={copyLinkActions}
      showPasswordCopy={showPasswordCopy}
      showSudoPasswordCopy={showSudoPasswordCopy}
      handleCopyPassword={handleCopyPassword}
      copyText={copyText}
      allowDelete={allowDelete}
      onEditHost={onEditHost}
      onShareHost={onShareHost}
      onLinkHost={() => setShowLink(true)}
      onDuplicate={onDuplicate}
      onSaveTemplate={() => setShowSaveTemplate(true)}
      onDelete={onDelete}
    />
  );
  const overrideDialog = authOverrideProtocol && (
    <HostAuthOverrideModal
      open
      onOpenChange={(open) => {
        if (!open) setAuthOverrideProtocol(null);
      }}
      host={host}
      protocol={authOverrideProtocol}
    />
  );
  const linkDialog = showLink && (
    <HostLinkDialog host={host} onClose={() => setShowLink(false)} />
  );
  const templateDialog = (
    <TemplateDialog
      open={showSaveTemplate}
      host={host}
      onClose={() => setShowSaveTemplate(false)}
    />
  );
  if (menuAnchor)
    return (
      <>
        {rowMenu}
        {overrideDialog}
        {linkDialog}
        {templateDialog}
      </>
    );
  const managementButtons = (
    <>
      {!essentialActions && showPasswordCopy && (
        <button
          tabIndex={tabIndex}
          title={t("nav.copyPassword")}
          onClick={(e) => handleCopyPassword(e, "password")}
          className={trayButtonClass}
        >
          <KeyIcon className="size-icon" />
        </button>
      )}
      {!essentialActions && showSudoPasswordCopy && (
        <button
          tabIndex={tabIndex}
          title={t("nav.copySudoPassword")}
          onClick={(e) => handleCopyPassword(e, "sudoPassword")}
          className={trayButtonClass}
        >
          <KeyIcon className="size-icon" />
        </button>
      )}
      {onEditHost && (
        <button
          tabIndex={tabIndex}
          title={t("hosts.editHostAction")}
          onClick={(e) => {
            e.stopPropagation();
            onEditHost();
          }}
          className={trayButtonClass}
        >
          <PencilIcon className="size-icon" />
        </button>
      )}
      {onShareHost && (
        <button
          tabIndex={tabIndex}
          title={t("hosts.shareHost")}
          onClick={(e) => {
            e.stopPropagation();
            onShareHost();
          }}
          className={trayButtonClass}
        >
          <ShareAndroidIcon className="size-icon" />
        </button>
      )}
      {rowMenu}
    </>
  );

  const trayOpenState = isTrayOpen || (isMenuOpen && !contextMenuPosition);
  // Hover mode keeps the tray open from React state rather than group-hover so
  // the virtualizer can reserve the expanded height for this row.
  const hoverTrayOpen =
    !noTray &&
    !alwaysShowTray &&
    !actionsOnly &&
    !shouldUseClickTray &&
    !selectionMode &&
    (isHovered || (isMenuOpen && !contextMenuPosition));
  // A collapsed tray must not earn the text column's gap-[3.5px]. Clipping to
  // max-h-0 leaves it a flex item, so every closed row measured ~3.5px taller
  // than its slot and the virtualizer spread the rows apart to match. The
  // negative margin cancels the gap while keeping the element in flow, so the
  // modes that animate open still have something to transition.
  const trayCollapsedClass = "invisible max-h-0 opacity-0 -mt-1";
  const trayVisibilityClass =
    alwaysShowTray || actionsOnly
      ? `overflow-hidden ${trayOpenState || alwaysShowTray ? "max-h-form-label opacity-100" : trayCollapsedClass}`
      : shouldUseClickTray
        ? `overflow-hidden ${trayOpenState ? "max-h-form-label opacity-100" : trayCollapsedClass}`
        : // No transition in hover mode: the row's height is set by the
          // virtualizer and snaps in a single frame, so animating the tray
          // against it leaves the open tray overflowing its shortened row for
          // the length of the animation. Both change together instead.
          `overflow-hidden ${hoverTrayOpen ? "max-h-form-label opacity-100" : trayCollapsedClass}`;

  const hostBadges = (
    <>
      {statusIndicators.length > 0 && (
        <HostDataItems
          host={host}
          items={statusIndicators}
          className="gap-1"
          noDots
        />
      )}
      {rowFields.showBadges && showPluginBadges && (
        <HostDataItems host={host} items={badges} className="gap-1" noDots />
      )}
      {rowFields.showSharedBadge && host.isShared && (
        <TooltipProvider delayDuration={300}>
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                className={`flex items-center gap-1 rounded-pill text-small px-1 py-0 text-link shrink-0 ${kit.selected} ${kit.pickedBox}`}
              >
                <PeopleIcon className="size-3" />
                {t("hosts.sharing.sharedBadge")}
              </span>
            </TooltipTrigger>
            <TooltipContent side={endSide}>
              {t("hosts.sharing.sharedBadgeTooltip", {
                owner: host.ownerUsername || "?",
                level: t(
                  `hosts.sharing.levels.${host.permissionLevel ?? "connect"}.label`,
                ),
              })}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </>
  );

  const spokenName = [
    host.name,
    rowFields.showAddress && formatHostAddress(host, rowFields),
    showTags && host.tags?.join(", "),
    buildStatusTooltip(host, availability, t, checksOff),
    host.isShared && t("hosts.sharing.sharedBadge"),
  ]
    .filter(Boolean)
    .join(", ");

  const trayToggle = !selectionMode && (shouldUseClickTray || actionsOnly) && (
    <button
      type="button"
      tabIndex={tabIndex}
      aria-expanded={isTrayOpen}
      title={isTrayOpen ? t("hosts.collapseActions") : t("hosts.expandActions")}
      onClick={(e) => {
        e.stopPropagation();
        onTrayOpenChange?.(!isTrayOpen);
      }}
      className={`-my-1 ms-auto flex items-center justify-center size-6 rounded-control text-fg-dim hover:text-fg-dim shrink-0 ${kit.hover}`}
    >
      <ChevronRightIcon className={`size-3 ${isTrayOpen ? "rotate-90" : ""}`} />
    </button>
  );

  // With no address or tags to show, a compact row fits on one line.
  const compactOneLine =
    isCompact && !rowFields.showAddress && !(showTags && !!host.tags?.length);
  const compactDetails = (
    <span className="sr-only">
      {formatHostAddress(host, { showUsername: true, showPort: true })}
      {host.tags?.length ? `, ${host.tags.join(", ")}` : ""}
    </span>
  );
  const compactActions = !selectionMode && (
    <div className="flex items-center min-w-0 max-w-full shrink-0 ms-auto">
      <div
        data-testid="host-inline-actions"
        className={`flex items-center gap-1 min-w-0 overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 ${alwaysShowTray || actionsOnly || trayOpenState || hoverTrayOpen ? "" : "hidden"}`}
      >
        {connectionButtons}
        <div
          className={
            alwaysShowTray || trayOpenState || hoverTrayOpen
              ? "flex items-center gap-1"
              : "hidden"
          }
        >
          {managementButtons}
        </div>
      </div>
      {trayToggle}
    </div>
  );

  return (
    <div
      {...dragProps}
      style={depthStyle}
      onPointerEnter={() => {
        if (defaultAction) preloadTabSurface(defaultAction);
        const preferredAction = getPreferredHostAction(
          host.id,
          availableActions,
          defaultAction,
        );
        if (preferredAction !== defaultAction) {
          preloadTabSurface(preferredAction);
        }
      }}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
      onContextMenu={(event) => {
        if (selectionMode || arrangeMode) return;
        event.preventDefault();
        event.stopPropagation();
        setContextMenuPosition({ x: event.clientX, y: event.clientY });
        onMenuOpenChange?.(true);
      }}
      data-host-id={host.id}
      role="treeitem"
      tabIndex={tabIndex}
      aria-level={depth + 1}
      aria-setsize={setSize}
      aria-posinset={posInSet}
      aria-expanded={onToggleExpand ? isExpanded : undefined}
      aria-selected={selectionMode ? selected : undefined}
      aria-label={spokenName}
      aria-current={inFront || undefined}
      onFocus={(event) => {
        // The keyboard gets the same tray as the pointer.
        if (
          event.target === event.currentTarget &&
          event.currentTarget.matches(":focus-visible")
        )
          onHoverChange?.(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget))
          onHoverChange?.(false);
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        if (selectionMode) onToggleSelect?.();
        else
          openDefault(
            event.ctrlKey || event.metaKey ? { forceNewTab: true } : undefined,
          );
      }}
      className={`group relative flex items-stretch select-none ${inFront ? kit.hoverSelected : kit.hover} ${
        canDrag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
      } ${
        selected
          ? kit.selected
          : stripeIndex % 2 === 1 && !isMenuOpen && !inFront
            ? kit.groupFill
            : ""
      } ${frame?.searchHostId === host.id || (inFront && !selected) ? `text-selected-fg ${kit.selected}` : ""} ${isMenuOpen && !inFront ? kit.hoverFill : ""} ${parentDragOver ? `${kit.selected} ${kit.ringFocus}` : ""} ${isDragging ? "opacity-40" : ""}`}
      {...hostMiddleClick({
        hostId: host.id,
        frame,
        selectionMode,
        isTouchOnly,
        openNew: () => openDefault({ forceNewTab: true }),
      })}
      onClick={(e) => {
        if (selectionMode) {
          onToggleSelect?.();
          return;
        }
        // On touch devices, open the action tray so the per-protocol buttons are
        // reachable. If the host only exposes a single action, just launch it.
        if (isTouchOnly) {
          e.stopPropagation();
          const otherProtocols = enabledHostProtocols(host).length;
          if (pageOnly || otherProtocols <= 1) {
            openDefault();
          } else {
            onTrayOpenChange?.(!isTrayOpen);
          }
          return;
        }
        const forceNewTab = e.ctrlKey || e.metaKey;
        if (doubleClickOpensNew) {
          if (singleClickTimer.current) clearTimeout(singleClickTimer.current);
          singleClickTimer.current = null;
          if (e.detail > 1) return;
          if (forceNewTab) {
            openDefault({ forceNewTab });
          } else {
            singleClickTimer.current = setTimeout(() => {
              singleClickTimer.current = null;
              openDefault();
            }, DOUBLE_CLICK_WINDOW_MS);
          }
          return;
        }
        if (openOnDoubleClick) return;
        openDefault(forceNewTab ? { forceNewTab } : undefined);
      }}
      onDoubleClick={(e) => {
        if (selectionMode || isTouchOnly) return;
        if (doubleClickOpensNew) {
          e.stopPropagation();
          if (singleClickTimer.current) clearTimeout(singleClickTimer.current);
          singleClickTimer.current = null;
          if (e.ctrlKey || e.metaKey) return;
          openDefault({ forceNewTab: true });
          return;
        }
        if (!openOnDoubleClick) return;
        e.stopPropagation();
        const forceNewTab = e.ctrlKey || e.metaKey;
        openDefault(forceNewTab ? { forceNewTab } : undefined);
      }}
    >
      {/* Status stripe */}
      {showStatusStripes && (
        <div
          data-locking={statusLocking}
          className={`host-status-stripe w-1 shrink-0 ${getStatusClasses(availability, statusScheme, "stripe", statusLoading)}`}
        />
      )}

      {canDrag && (
        <div
          className="flex items-center justify-center w-4 shrink-0 text-fg-dim group-hover:text-fg-dim"
          title={t("hosts.dragToRearrange")}
        >
          <GrabberIcon className="size-3" />
        </div>
      )}

      {!isCompact && showOsLogo && (
        <LeadingIcon
          host={host}
          size="large"
          className={`ms-2 self-center text-fg-dim ${dimmed ? "opacity-40" : ""}`}
          fallback={
            <ServerIcon
              className={`ms-2 size-4 shrink-0 self-center text-fg-dim ${dimmed ? "opacity-40" : ""}`}
            />
          }
        />
      )}
      <div
        // On touch both lines of a compact row end in a 24px button.
        className={`flex flex-col flex-1 min-w-0 ${tokens.rowPadding} ${isCompact ? "pointer-coarse:gap-2" : "gap-1"}`}
      >
        {/* Name row */}
        <div
          data-drag-label
          className={`flex items-center gap-1 min-w-0 ${isCompact ? "min-h-icon" : ""}`}
        >
          {onToggleExpand && (
            <button
              type="button"
              // The arrow keys fold the row.
              tabIndex={-1}
              aria-hidden
              title={
                isExpanded
                  ? t("hosts.collapseSubHosts")
                  : t("hosts.expandSubHosts")
              }
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand();
              }}
              className="-my-1 flex size-6 shrink-0 items-center justify-center text-fg-dim hover:text-fg"
            >
              <ChevronRightIcon
                className={`size-icon ${isExpanded ? "rotate-90" : ""}`}
              />
            </button>
          )}
          {selectionMode && <CheckboxMark checked={!!selected} />}
          {isCompact && showOsLogo && (
            <LeadingIcon
              host={host}
              className={`text-fg-dim ${dimmed ? "opacity-40" : ""}`}
              fallback={
                <ServerIcon
                  className={`size-icon shrink-0 text-fg-dim ${dimmed ? "opacity-40" : ""}`}
                />
              }
            />
          )}
          <ColorMark color={color} />
          <TooltipProvider delayDuration={300}>
            {/* Hidden while the host menu is open so it never covers it. */}
            <Tooltip open={isMenuOpen ? false : undefined}>
              <TooltipTrigger asChild>
                <span
                  data-open={markOpen || undefined}
                  data-offline={dimmed || undefined}
                  className={`${tokens.nameTextSize} font-strong truncate ${markOpen ? "text-link" : dimmed ? "text-fg-dim" : "text-fg"} `}
                >
                  {host.name}
                </span>
              </TooltipTrigger>
              <TooltipContent
                side={endSide}
                className={
                  isCompact
                    ? "max-w-side-list whitespace-pre-line break-words"
                    : ""
                }
              >
                {isCompact
                  ? [
                      host.name,
                      formatHostAddress(host, {
                        showUsername: true,
                        showPort: true,
                      }),
                      host.tags?.join(", "),
                      buildStatusTooltip(host, availability, t, checksOff),
                    ]
                      .filter(Boolean)
                      .join("\n")
                  : buildStatusTooltip(host, availability, t, checksOff)}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <CarefulMark host={host} />
          {rowFields.showPinIcon && host.pin && (
            <PinIcon className="size-3 text-accent shrink-0" />
          )}
          {host.lock && (
            <TooltipProvider delayDuration={300}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span data-testid="host-managed-marker" className="shrink-0">
                    <LockIcon className="size-3 text-fg-dim" />
                  </span>
                </TooltipTrigger>
                <TooltipContent side={endSide}>
                  {t("hosts.managedTooltip", {
                    plugin: host.lock.pluginName,
                  })}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {!isCompact && hostBadges}
          {!isCompact && trayToggle}
          {compactOneLine && compactDetails}
          {compactOneLine && hostBadges}
          {compactOneLine && compactActions}
          {((openCount > 0 && frame?.showClose) ||
            (frame?.menuButton && !selectionMode) ||
            canMove) && (
            <span className="ms-auto flex shrink-0 items-center">
              {openCount > 0 && frame?.showClose && (
                <RowEndButton
                  data-testid="host-close"
                  tabIndex={tabIndex}
                  label={t("frame.closeHost")}
                  onClick={(e) => {
                    e.stopPropagation();
                    frame.close(host.id);
                  }}
                >
                  <XIcon />
                </RowEndButton>
              )}
              {frame?.menuButton && !selectionMode && (
                <RowEndButton
                  data-testid="host-menu-button"
                  tabIndex={tabIndex}
                  always={isMenuOpen}
                  label={t("frame.hostMenu")}
                  onClick={(e) => {
                    e.stopPropagation();
                    const box = e.currentTarget.getBoundingClientRect();
                    setContextMenuPosition({ x: box.left, y: box.bottom });
                    onMenuOpenChange?.(true);
                  }}
                >
                  <ThreeBarsIcon />
                </RowEndButton>
              )}
              {canMove && (
                <RowMoveMenu
                  rowKey={`host:${host.id}`}
                  name={host.name}
                  tabIndex={tabIndex}
                />
              )}
            </span>
          )}
        </div>

        {isCompact && !compactOneLine && (
          <div
            data-testid="host-details-row"
            className="flex items-center min-w-0 min-h-icon"
          >
            {compactDetails}
            <div
              aria-hidden
              className="flex items-center gap-1 flex-1 min-w-0 overflow-hidden"
            >
              {hostBadges}
              {rowFields.showAddress && (
                <span
                  className="text-small text-fg-dim font-mono min-w-0 truncate"
                  title={host.ip}
                >
                  {formatHostAddress(host, {
                    ...rowFields,
                    showUsername: false,
                  })}
                </span>
              )}
              {showTags && !!host.tags?.length && (
                <div className="flex flex-1 basis-0 min-w-0 flex-wrap h-lh text-small overflow-hidden gap-x-1">
                  {host.tags.map((tag) => (
                    <span
                      key={tag}
                      data-testid="host-inline-tag"
                      className={`rounded-pill px-1 text-small text-fg-dim lowercase truncate max-w-short-field min-w-0 shrink-0 ${kit.hoverFill}`}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {compactActions}
          </div>
        )}

        {tokens.showAddressRow && (
          <span
            aria-hidden
            className="text-small text-fg-dim truncate font-mono"
          >
            {formatHostAddress(host, rowFields)}
          </span>
        )}

        {/* Tag pills */}
        {showTags && !isCompact && host.tags && host.tags.length > 0 && (
          <div
            aria-hidden
            className="flex items-center gap-1 min-w-0 overflow-hidden"
          >
            {host.tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className={`rounded-pill px-1 text-small text-fg-dim lowercase shrink-0 ${kit.hoverFill}`}
              >
                {tag}
              </span>
            ))}
            {host.tags.length > 4 && (
              <span className="text-small text-fg-dim shrink-0">
                +{host.tags.length - 4}
              </span>
            )}
          </div>
        )}

        {/* Connection buttons: permanent in "always"/"actionsOnly" modes, or shown once the chevron opens the tray in click mode */}
        {!isCompact &&
          !selectionMode &&
          (alwaysShowTray ||
            actionsOnly ||
            (shouldUseClickTray && isTrayOpen)) &&
          trayEntries.length > 0 && (
            <div className="flex items-center flex-wrap gap-1">
              {connectionButtons}
            </div>
          )}

        {/* Action tray, slides open on hover (default) or via chevron in click-tray mode */}
        {!isCompact && (
          <div className={trayVisibilityClass}>
            {tokens.showResourceRow &&
              isOnline &&
              ((host.cpu != null && host.cpu > 0) ||
                (host.ram != null && host.ram > 0)) && (
                <HostResourceBars host={host} />
              )}

            <div
              className={`flex flex-col gap-1 ${alwaysShowTray || actionsOnly || shouldUseClickTray ? "" : "pt-1"}`}
            >
              {/* Connection buttons, only shown here when not already shown above */}
              {!alwaysShowTray &&
                !actionsOnly &&
                !shouldUseClickTray &&
                trayEntries.length > 0 && (
                  <div className="flex items-center flex-wrap gap-0">
                    {connectionButtons}
                  </div>
                )}

              {/* Management buttons row */}
              <div
                className={`flex items-center gap-0 ${kit.lineTop} ${alwaysShowTray || actionsOnly || shouldUseClickTray ? "pt-1" : "pt-1 mt-0"}`}
              >
                {managementButtons}
              </div>
            </div>
          </div>
        )}
        {overrideDialog}
        {linkDialog}
        {templateDialog}
      </div>
    </div>
  );
}

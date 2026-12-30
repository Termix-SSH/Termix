import type { TerminalIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { actionOrder, type HostActionDef } from "@/registry/host-contributions";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import type {
  HostClickBehavior,
  HostRowFields,
  HostTrayTrigger,
} from "@/types/host-sidebar-preferences";
import type { Host, TabType } from "@/types/ui-types";
import { HOST_PAGE_TAB, showsInBar } from "../host-bar-actions";
import { buildStatusTooltip, formatHostAddress } from "./host-row-format";
import type { HostRowEntry } from "./host-row-entry";

/** Plugin actions of a host in row order, ready to draw and run. */
export function buildRowEntries(
  actions: HostActionDef[],
  {
    host,
    t,
    barActions,
    hostBar,
    shell,
    run,
  }: {
    host: Host;
    t: (key: string) => string;
    barActions: Record<string, boolean>;
    hostBar?: Record<string, boolean>;
    shell: TabShellCallbacks;
    run: (action: HostActionDef) => void;
  },
): HostRowEntry[] {
  return actions
    .map((action) => {
      const items = action.items?.(host);
      return {
        key: action.id,
        order: actionOrder(action),
        icon: action.icon as typeof TerminalIcon,
        label: action.label?.(host) ?? t(action.titleKey),
        tabType: action.tabType,
        tray: showsInBar(barActions, action, hostBar),
        items:
          items && items.length > 1
            ? items.map((item) => ({
                id: item.id,
                label: item.label,
                run: () => item.run(host, shell),
              }))
            : undefined,
        run: () =>
          items && items.length === 1 ? items[0].run(host, shell) : run(action),
      };
    })
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}

/** What a click on the row runs, and what the "click opens" menu shows. */
export interface RowClick {
  /** Entries a click can be set to. */
  clickable: HostRowEntry[];
  /** The entry a click runs. Unset runs the first way to connect. */
  entry?: HostRowEntry;
  /** The tab a click opens, empty when nothing can. */
  action: TabType;
  defaultLabel: string;
  /** This host's own pick, or "" for the default. */
  picked: string;
}

/**
 * What a click runs: this host's pick, then the default pick, then the first
 * way to connect. Host page only mode always opens the page.
 */
export function resolveRowClick({
  entries,
  pageOnly,
  hostPick,
  userPick,
  hostClickBehavior,
  connectAction,
}: {
  entries: HostRowEntry[];
  pageOnly: boolean;
  hostPick?: string;
  userPick?: string;
  hostClickBehavior: HostClickBehavior;
  connectAction: TabType;
}): RowClick {
  const clickable = entries.filter((entry) => !entry.items);
  const pickFrom = (id: string | undefined) =>
    id ? clickable.find((entry) => entry.key === id) : undefined;
  const byDefault =
    pickFrom(userPick) ??
    (hostClickBehavior === "hostPage"
      ? clickable.find((entry) => entry.tabType === HOST_PAGE_TAB)
      : undefined);
  const entry = pageOnly ? undefined : (pickFrom(hostPick) ?? byDefault);
  return {
    clickable,
    entry,
    action: entry ? (entry.tabType ?? "") : connectAction,
    defaultLabel:
      byDefault?.label ??
      clickable.find((item) => item.tabType === connectAction)?.label ??
      "",
    picked: pickFrom(hostPick)?.key ?? "",
  };
}

/**
 * The menu leads with three ways to open the host: the row's own buttons
 * first, then the rest in order. Everything else is under More tools.
 */
export function menuSections(
  entries: HostRowEntry[],
  pageOnly: boolean,
): { top: HostRowEntry[]; rest: HostRowEntry[] } {
  const usable = pageOnly ? entries.filter((entry) => !entry.tabType) : entries;
  const top = [
    ...usable.filter((entry) => entry.tray),
    ...usable.filter((entry) => !entry.tray),
  ].slice(0, 3);
  return { top, rest: usable.filter((entry) => !top.includes(entry)) };
}

/**
 * How the row shows its action tray. The new shell's tool row holds the
 * tools, so its rows keep none. Touch keeps the tray: it has no hover or right
 * click to reach the menu.
 */
export type TrayMode = "none" | "always" | "actionsOnly" | "click" | "hover";

export function trayModeOf({
  framed,
  touch,
  trigger,
}: {
  framed: boolean;
  touch: boolean;
  trigger: HostTrayTrigger;
}): TrayMode {
  if (framed && !touch) return "none";
  if (trigger === "always") return "always";
  if (trigger === "actionsOnly") return "actionsOnly";
  return trigger === "click" || touch ? "click" : "hover";
}

/** Whether the tray under a comfortable row is open. */
export function trayShown(
  mode: TrayMode,
  { open, hoverOpen }: { open: boolean; hoverOpen: boolean },
): boolean {
  if (mode === "always") return true;
  if (mode === "actionsOnly" || mode === "click") return open;
  return hoverOpen;
}

/** What a screen reader says for the row. */
export function spokenHostName({
  host,
  rowFields,
  showTags,
  status,
  checksOff,
  t,
}: {
  host: Host;
  rowFields: HostRowFields;
  showTags: boolean;
  status: "online" | "offline" | "unknown";
  checksOff: boolean;
  t: (key: string) => string;
}): string {
  return [
    host.name,
    rowFields.showAddress && formatHostAddress(host, rowFields),
    showTags && host.tags?.join(", "),
    buildStatusTooltip(host, status, t, checksOff),
    host.isShared && t("hosts.sharing.sharedBadge"),
  ]
    .filter(Boolean)
    .join(", ");
}

/** The name's tooltip. A compact row also says what it has no room for. */
export function hostTooltip({
  host,
  compact,
  status,
  checksOff,
  t,
}: {
  host: Host;
  compact: boolean;
  status: "online" | "offline" | "unknown";
  checksOff: boolean;
  t: (key: string) => string;
}): string {
  const statusText = buildStatusTooltip(host, status, t, checksOff);
  if (!compact) return statusText;
  return [
    host.name,
    formatHostAddress(host, { showUsername: true, showPort: true }),
    host.tags?.join(", "),
    statusText,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A row's own small buttons. */
export const trayButtonClass = (compact: boolean) =>
  `flex items-center justify-center ${compact ? "size-4" : "size-6"} rounded-control text-fg-dim hover:text-fg ${kit.hover}`;

/** Whether a row's tool tray is out, and whether hover is what opened it. */
export function trayState({
  mode,
  isTrayOpen,
  isMenuOpen,
  fromRightClick,
  isHovered,
  selectionMode,
}: {
  mode: TrayMode;
  isTrayOpen: boolean;
  isMenuOpen: boolean;
  fromRightClick: boolean;
  isHovered: boolean;
  selectionMode: boolean;
}) {
  // The menu keeps the tray open, but not one opened by a right click.
  const menuFromTray = isMenuOpen && !fromRightClick;
  const open = isTrayOpen || menuFromTray;
  // Hover mode keeps the tray open from React state rather than group-hover so
  // the virtualizer can reserve the expanded height for this row.
  const hoverOpen =
    mode === "hover" && !selectionMode && (isHovered || menuFromTray);
  return {
    open: open || hoverOpen,
    shown: trayShown(mode, { open, hoverOpen }),
  };
}

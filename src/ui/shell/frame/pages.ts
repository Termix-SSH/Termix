import { useMemo, type ComponentType } from "react";
import {
  BellIcon,
  CodeSquareIcon,
  DashboardIcon,
  DeviceDesktopIcon,
  FileDirectoryIcon,
  KeyIcon,
  LinkIcon,
  PackageIcon,
  PlugIcon,
  ServerIcon,
  SyncIcon,
  TerminalIcon,
  ZapIcon,
  type Icon,
} from "@/components/icons";
import {
  useRailItems,
  RAIL_ITEMS,
  listRegisteredRailItems,
  type RailItemDef,
} from "@/sidebar/rail-items";
import { getTabType, useTabTypes } from "@/registry/tab-registry";
import { hasFeatureFrontend } from "@/registry/feature-frontends";
import { usePluginUiPreferences, useTranslation } from "@/app-api";
import { useInterfaceDefaults } from "@/shell/interface-defaults";
import { usePinnedPages, usePinnedPagesSet } from "@/shell/layout/use-layout";
import { withDefaultPins } from "@/types/layout-settings";

/**
 * A place in the app that is not a host: Hosts, Dashboard, Snippets, Tunnels
 * and every page a plugin adds. Each opens as one tab of its own.
 */
export interface PageDef {
  id: string;
  label: string;
  /** Our own icon, or the plugin's from its manifest. */
  icon: Icon | null;
  pluginIcon?: ComponentType<{ className?: string }>;
  /** Old plugins sit in their own group. */
  group: "core" | "plugin";
  /** The tab type it opens. */
  tabType: string;
}

/** Every core page has its own icon, so none look alike. */
const CORE_ICONS: Record<string, Icon> = {
  dashboard: DashboardIcon,
  hosts: ServerIcon,
  snippets: CodeSquareIcon,
  "port-forwarding": LinkIcon,
  tunnel: LinkIcon,
  credentials: KeyIcon,
  connections: PlugIcon,
  "quick-connect": ZapIcon,
  plugins: PackageIcon,
  sync: SyncIcon,
  "local-terminal": TerminalIcon,
  "local-files": FileDirectoryIcon,
  files: FileDirectoryIcon,
  alerts: BellIcon,
  rdp: DeviceDesktopIcon,
};

/**
 * Shown elsewhere: alerts are on the bell, Settings and New host have their
 * own buttons. host-manager only sends old saved tabs to Hosts, and the
 * Homepage tab only opens old saved Homepage tabs as the dashboard.
 */
const NOT_PAGES = new Set([
  "host-manager",
  "alerts",
  "settings",
  "add-host",
  "host-defaults",
  "homepage",
  // Opened by a connection that needs it, and from Secret sources.
  "vault-unlock",
]);

/** Whether a rail item is a page that can be pinned. */
export const isPage = (id: string) => !NOT_PAGES.has(id);

/** Order of the first core pages in the page menu. */
const CORE_ORDER = ["dashboard", "hosts", "credentials"];

export function pageIcon(id: string): Icon | null {
  return CORE_ICONS[id] ?? null;
}

function isPluginItem(item: RailItemDef): boolean {
  return !!item.pluginId && !hasFeatureFrontend(item.pluginId);
}

/** All pages the user can open, core ones first, then plugin pages. */
export function usePages(): PageDef[] {
  const { t } = useTranslation();
  const railItems = useRailItems();
  const tabTypes = useTabTypes();
  return useMemo(() => {
    const pages: PageDef[] = [];
    const seen = new Set<string>();
    const add = (page: PageDef) => {
      if (seen.has(page.id) || !isPage(page.id)) return;
      seen.add(page.id);
      pages.push(page);
    };
    if (getTabType("dashboard"))
      add({
        id: "dashboard",
        label: t("tab.dashboard"),
        icon: CORE_ICONS.dashboard,
        group: "core",
        tabType: "dashboard",
      });
    for (const item of railItems) {
      if (item.hidden) continue;
      const plugin = isPluginItem(item);
      add({
        id: item.id,
        label: t(item.labelKey),
        icon: plugin ? null : (CORE_ICONS[item.id] ?? null),
        pluginIcon: plugin || !CORE_ICONS[item.id] ? item.icon : undefined,
        group: plugin ? "plugin" : "core",
        tabType: item.id,
      });
    }
    // Plugin pages that only registered a tab, with no rail entry.
    const railIds = new Set(
      [...RAIL_ITEMS, ...listRegisteredRailItems()].map((item) => item.id),
    );
    for (const def of tabTypes) {
      if (
        railIds.has(def.id) ||
        !def.singleton ||
        def.requiresHost ||
        !def.hostless
      )
        continue;
      const plugin = !!def.pluginId && !hasFeatureFrontend(def.pluginId);
      const label = def.titleKey ? t(def.titleKey) : def.id;
      // A tab its plugin's page of the same name opens is not a second page.
      if (
        railItems.some(
          (item) =>
            item.pluginId === def.pluginId && t(item.labelKey) === label,
        )
      )
        continue;
      add({
        id: def.id,
        label,
        icon: plugin ? null : (CORE_ICONS[def.id] ?? null),
        pluginIcon: def.icon,
        group: plugin ? "plugin" : "core",
        tabType: def.id,
      });
    }
    const rank = (page: PageDef) => {
      const at = CORE_ORDER.indexOf(page.id);
      return at === -1 ? CORE_ORDER.length : at;
    };
    return [
      ...pages
        .filter((p) => p.group === "core")
        .sort((a, b) => rank(a) - rank(b)),
      ...pages
        .filter((p) => p.group === "plugin")
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
  }, [t, railItems, tabTypes]);
}

/** The tab type a page id opens. */
export function pageTabType(id: string): string {
  return id;
}

interface OldRailPins extends Record<string, unknown> {
  railPins?: string[];
  railPinsSet?: boolean;
}

/**
 * The pages pinned at the top of the sidebar. A locked admin template wins
 * and hides the pin buttons. Until the user pins something, the apps they
 * pinned to the 26.12 rail (or the admin's defaults) follow the defaults.
 */
export function usePagePins(): { pinned: string[]; locked: boolean } {
  const pinned = usePinnedPages();
  const pinnedSet = usePinnedPagesSet();
  const { values } = usePluginUiPreferences<OldRailPins>();
  const { template } = useInterfaceDefaults();
  return useMemo(() => {
    if (template?.locked)
      return { pinned: withDefaultPins(template.pins), locked: true };
    if (pinnedSet) return { pinned, locked: false };
    if (values.railPinsSet)
      return { pinned: withDefaultPins(values.railPins ?? []), locked: false };
    if (template?.pins?.length)
      return { pinned: withDefaultPins(template.pins), locked: false };
    return { pinned, locked: false };
  }, [pinned, pinnedSet, values.railPins, values.railPinsSet, template]);
}

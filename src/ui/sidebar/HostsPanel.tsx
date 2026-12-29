import { hostsChanged } from "@/lib/change-events";
import { RefreshIcon } from "@/components/spinner";
import { SearchBox } from "@/components/search-box";
import {
  enabledHostProtocols,
  useHostProtocols,
} from "@/registry/host-protocols";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { ComponentSlot } from "@/shell/ActionSlot";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import { AddButton, Button } from "@/components/button";
import { Pane } from "@/components/pane";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { getSSHHosts } from "@/api/ssh-host-management-api";
import type { SSHHostWithStatus } from "@/api/types";
import { type Host, type HostFolder, type TabType } from "@/types/ui-types";
import { useServerStatus } from "@/lib/server-status";
import { pluginName } from "@/lib/plugin-i18n";
import {
  type HostGroupKey,
  type HostSidebarFilterState,
} from "@/types/host-sidebar-preferences";
import {
  invokeAction,
  useSettings,
  useSlotContributions,
  useTabs,
  useTranslation,
} from "@/app-api";
import {
  parseHostRows,
  setBarActions,
  setHostRowSaver,
  setHostRows,
} from "./tree/host-bar-actions";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowSwitchIcon,
  CheckIcon,
  ChecklistIcon,
  FileDirectoryIcon,
  FilterIcon,
  FoldIcon,
  GrabberIcon,
  KebabHorizontalIcon,
  SlidersIcon,
  StackIcon,
  UnfoldIcon,
  UploadIcon,
  XIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { SidebarTree, isFolder } from "./tree";
import { useOpenSettingsPage } from "@/hooks/use-open-settings-page";
import { sortHostTree, type SortKey } from "./host-sort";
import { withLiveStatus } from "./live-host-status";
import { useHostSidebarPreferences } from "./tree/hooks/useHostSidebarPreferences";
import { useArrangeLock } from "./use-arrange-lock";
import { useHostPolicy } from "../hosts/use-host-policy";
import { slotMenuItems } from "./slot-menu-items";
import { pluginIcon } from "@/shell/plugin-icon-component";

import { kit } from "@/components/kit-looks";
import { requestShare } from "@/hosts/page-requests";
import { deleteSmartFolder } from "@/api/smart-folders-api";
import { smartFoldersChanged } from "@/lib/change-events";
import { useConfirm } from "@/components/surface/surface-hooks";
import { lazyPart } from "@/lib/lazy-part";
import { hostOs, osLogoId } from "@/hosts/host-os";
import type { SmartFolder, SmartRule } from "@/types/smart-folders";
import { useHostUsage, useSmartFolders } from "./use-smart-folders";
import { filtersToRules, flatHosts, smartFolderNodes } from "./smart-folders";

type FilterState = HostSidebarFilterState;

const DEFAULT_FILTERS: FilterState = {
  status: [],
  authType: [],
  protocol: [],
  features: [],
  tags: [],
};

type GroupKey = HostGroupKey;

const SmartFolderDialog = lazyPart(() =>
  import("./SmartFolderDialog").then((m) => m.SmartFolderDialog),
);

function flattenHosts(folder: HostFolder): Host[] {
  const out: Host[] = [];
  for (const child of folder.children) {
    if (isFolder(child)) out.push(...flattenHosts(child));
    else out.push(child);
  }
  return out;
}

/** A host's auth type, an old alias read as the type that replaced it. */
type AuthOf = (host: Host) => string | undefined;

function hostGroupNames(host: Host, key: GroupKey, authOf: AuthOf): string[] {
  switch (key) {
    case "tag":
      return host.tags && host.tags.length > 0 ? host.tags : ["__none__"];
    case "status":
      return [host.online ? "online" : "offline"];
    case "protocol": {
      const protos: string[] = [];
      if (host.enableSsh) protos.push("ssh");
      for (const protocol of enabledHostProtocols(host)) {
        protos.push(protocol.id);
      }
      return protos.length > 0 ? protos : ["__none__"];
    }
    case "auth":
      return [authOf(host) || "none"];
    default:
      return ["__none__"];
  }
}

function groupHosts(
  tree: HostFolder,
  key: GroupKey,
  labelFor: (key: GroupKey, group: string) => string,
  authOf: AuthOf,
): HostFolder {
  if (key === "folder") return tree;
  const hosts = flattenHosts(tree);
  const groups = new Map<string, Host[]>();
  for (const host of hosts) {
    for (const name of hostGroupNames(host, key, authOf)) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name)!.push(host);
    }
  }
  const children: (Host | HostFolder)[] = [...groups.entries()]
    .sort((a, b) => labelFor(key, a[0]).localeCompare(labelFor(key, b[0])))
    .map(([group, members]) => ({
      name: labelFor(key, group),
      path: `__group__:${key}:${group}`,
      children: members,
    }));
  return { name: "root", children };
}

/** Plugin id to the host setting that switches it on. */
type HostSwitches = Record<string, string>;

function hostPassesFilters(
  host: Host,
  filters: FilterState,
  switches: HostSwitches,
  authOf: AuthOf,
): boolean {
  if (filters.status.length > 0) {
    const ok =
      (filters.status.includes("online") && host.online) ||
      (filters.status.includes("offline") && host.status === "offline") ||
      (filters.status.includes("pinned") && !!host.pin);
    if (!ok) return false;
  }
  if (filters.authType.length > 0) {
    if (
      !filters.authType.includes(
        authOf(host) as FilterState["authType"][number],
      )
    )
      return false;
  }
  if (filters.protocol.length > 0) {
    const ok =
      (filters.protocol.includes("ssh") && host.enableSsh) ||
      enabledHostProtocols(host).some((protocol) =>
        filters.protocol.includes(protocol.id),
      );
    if (!ok) return false;
  }
  // A saved filter for a plugin that is gone or off is ignored.
  const features = filters.features.filter((id) => switches[id]);
  if (features.length > 0) {
    const ok = features.some(
      (id) => host.pluginSettings?.[id]?.[switches[id]] === true,
    );
    if (!ok) return false;
  }
  if (filters.tags.length > 0) {
    const ok = filters.tags.some((tag) => host.tags?.includes(tag));
    if (!ok) return false;
  }
  return true;
}

function applyFilters(
  folder: HostFolder,
  filters: FilterState,
  switches: HostSwitches,
  authOf: AuthOf,
): HostFolder {
  const active = Object.values(filters).some((arr) => arr.length > 0);
  if (!active) return folder;

  const filteredChildren = folder.children
    .map((child) => {
      if (isFolder(child))
        return applyFilters(child, filters, switches, authOf);
      return hostPassesFilters(child, filters, switches, authOf) ? child : null;
    })
    .filter((child): child is Host | HostFolder => {
      if (child === null) return false;
      if (isFolder(child)) return child.children.length > 0;
      return true;
    });
  return { ...folder, children: filteredChildren };
}

export function HostsPanel({
  onOpenTab,
  onEditHost,
  hostTree,
  loading,
  active = true,
  onCloseSidebar,
  query,
}: {
  onOpenTab: (
    host: Host,
    type: TabType,
    options?: {
      data?: Record<string, unknown>;
      label?: string;
      forceNewTab?: boolean;
    },
  ) => void;
  onEditHost: (host: Host) => void;
  hostTree?: HostFolder;
  loading?: boolean;
  active?: boolean;
  query?: string;
  /** Runs after a host opened, when the user picked that in the settings. */
  onCloseSidebar?: () => void;
}) {
  const { t } = useTranslation();
  const hostPolicy = useHostPolicy();
  const { statuses, getStatus } = useServerStatus();
  const liveHostTree = useMemo(
    () => (hostTree ? withLiveStatus(hostTree, getStatus) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- statuses changes when a host status changes
    [hostTree, statuses, getStatus],
  );
  const hostSwitchPlugins = usePluginHostSections().filter(
    (plugin) => !!plugin.contributes?.settings?.host?.enableKey,
  );
  const hostSwitches: Record<string, string> = Object.fromEntries(
    hostSwitchPlugins.map((plugin) => [
      plugin.id,
      plugin.contributes!.settings!.host!.enableKey!,
    ]),
  );
  const importMenu = useSlotContributions("hosts.importMenu");
  const hasImportMenu = importMenu.length > 0;
  const importMenuItems = slotMenuItems(importMenu);
  const hostProtocols = useHostProtocols();
  const sshAuthProviders = useSshAuthProviders();
  const authOf = (host: Host) =>
    sshAuthProviders.find(host.authType)?.type ?? host.authType;
  const [hostSearch, setHostSearch] = useState("");
  const openSettingsPage = useOpenSettingsPage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rawHosts, setRawHosts] = useState<SSHHostWithStatus[]>([]);
  const tabs = useTabs();
  const { preferences: sidebarPrefs, update: updateSidebarPrefs } =
    useHostSidebarPreferences();
  useEffect(() => {
    setBarActions(sidebarPrefs.display.barActions);
  }, [sidebarPrefs.display.barActions]);
  // Per host click and row button choices, kept in a user setting.
  const userSettings = useSettings("user");
  const savedHostRows = userSettings.values.hostRows;
  useEffect(() => {
    setHostRows(parseHostRows(savedHostRows));
  }, [savedHostRows]);
  const saveUserSettings = userSettings.save;
  useEffect(() => {
    if (!userSettings.loaded) return;
    setHostRowSaver((all) => {
      void saveUserSettings({ hostRows: all }).catch(() => {});
    });
    return () => setHostRowSaver(null);
  }, [userSettings.loaded, saveUserSettings]);
  const sortKey = sidebarPrefs.sort.key;
  const pinnedFirst = sidebarPrefs.sort.pinnedFirst;
  const { arrangeLocked, toggleArrangeLock } = useArrangeLock(
    "hostSidebarArrangeLocked",
  );
  const groupKey = sidebarPrefs.groupKey;
  const filterState = sidebarPrefs.filters;
  const filterActive = Object.values(filterState).some((arr) => arr.length > 0);
  const allTags = useMemo(
    () => [...new Set(rawHosts.flatMap((h) => h.tags ?? []))],
    [rawHosts],
  );

  const smartFolders = useSmartFolders();
  const smartUses = (field: SmartRule["field"]) =>
    smartFolders.some((folder) =>
      folder.rules.rules.some((rule) => rule.field === field),
    );
  const usage = useHostUsage(smartUses("lastUsed") || smartUses("os"));
  // The hosts the tree shows before grouping, so smart folders follow the
  // sidebar's sort and filters too.
  const switchKey = JSON.stringify(hostSwitches);
  const shownTree = useMemo(
    () =>
      liveHostTree
        ? applyFilters(
            sortHostTree(liveHostTree, sortKey, pinnedFirst),
            filterState,
            hostSwitches,
            authOf,
          )
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hostSwitches and authOf are new each render, their sources are listed
    [
      liveHostTree,
      sortKey,
      pinnedFirst,
      filterState,
      switchKey,
      sshAuthProviders,
    ],
  );
  const smartNodes = useMemo(() => {
    if (!shownTree || smartFolders.length === 0) return [];
    const nodes = smartFolderNodes(
      flatHosts(shownTree.children),
      smartFolders,
      {
        authOf,
        protocolsOf: (host) => [
          ...(host.enableSsh ? ["ssh"] : []),
          ...enabledHostProtocols(host).map((protocol) => protocol.id),
        ],
        switches: hostSwitches,
        osOf: (host) =>
          osLogoId(usage.get(String(host.id))?.os ?? hostOs(host.id)),
        lastUsedOf: (host) => {
          const at = usage.get(String(host.id))?.lastUsedAt;
          return at ? Date.parse(at) : null;
        },
        now: Date.now(),
      },
    );
    // A flat list sorts as one, not folder by folder.
    return nodes.map((node) => sortHostTree(node, sortKey, pinnedFirst));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shownTree already changes with switches and sign in kinds
  }, [shownTree, smartFolders, usage, hostProtocols, sortKey, pinnedFirst]);

  const rows = useMemo(
    () =>
      shownTree
        ? [
            ...smartNodes,
            ...groupHosts(shownTree, groupKey, groupLabel, authOf).children,
          ]
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupLabel and authOf are new each render, their sources are listed
    [shownTree, smartNodes, groupKey, sshAuthProviders, hostProtocols, t],
  );

  const confirm = useConfirm();
  const [smartEdit, setSmartEdit] = useState<{
    folder: SmartFolder | null;
    rules?: SmartRule[];
  } | null>(null);

  async function handleSmartFolder(id: number, action: "edit" | "delete") {
    const folder = smartFolders.find((entry) => entry.id === id);
    if (!folder) return;
    if (action === "edit") {
      setSmartEdit({ folder });
      return;
    }
    const ok = await confirm({
      title: t("smartFolders.deleteConfirm", { name: folder.name }),
    });
    if (!ok) return;
    try {
      await deleteSmartFolder(id);
      smartFoldersChanged.notify();
    } catch {
      toast.error(t("smartFolders.deleteFailed"));
    }
  }

  function handleSortChange(key: SortKey) {
    updateSidebarPrefs((prev) => ({
      ...prev,
      sort: { ...prev.sort, key },
    }));
  }

  function handleArrangeLockToggle() {
    const unlocking = arrangeLocked;
    toggleArrangeLock();
    // Reordering under name/IP/status sort is pointless -- the tree would
    // just re-sort the row away from where it was dropped.
    if (unlocking && sortKey !== "manual") {
      handleSortChange("manual");
      toast.info(t("hosts.arrangeUnlockedSwitchedToManual"));
    }
  }

  function handlePinnedFirstChange(enabled: boolean) {
    updateSidebarPrefs((prev) => ({
      ...prev,
      sort: { ...prev.sort, pinnedFirst: enabled },
    }));
  }

  function handleGroupChange(key: GroupKey) {
    updateSidebarPrefs((prev) => ({ ...prev, groupKey: key }));
  }

  function groupLabel(key: GroupKey, group: string): string {
    if (group === "__none__") return t("hosts.groupUngrouped");
    if (key === "status")
      return group === "online"
        ? t("hosts.filterOnline")
        : t("hosts.filterOffline");
    if (key === "protocol") return group.toUpperCase();
    if (key === "auth") {
      const labelKey = sshAuthProviders.find(group)?.labelKey;
      return labelKey ? t(labelKey, { defaultValue: group }) : group;
    }
    return group;
  }

  function handleFilterToggle<K extends keyof FilterState>(
    group: K,
    value: FilterState[K][number],
  ) {
    updateSidebarPrefs((prev) => {
      const arr = prev.filters[group] as string[];
      const next = arr.includes(value as string)
        ? arr.filter((v) => v !== value)
        : [...arr, value as string];
      return { ...prev, filters: { ...prev.filters, [group]: next } };
    });
  }

  function handleFilterClear() {
    updateSidebarPrefs((prev) => ({ ...prev, filters: DEFAULT_FILTERS }));
  }

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getSSHHosts()
        .then((hosts) => {
          if (!cancelled) setRawHosts(hosts);
        })
        .catch(() => {});
    };
    load();
    const leave = hostsChanged.subscribe(load);
    return () => {
      cancelled = true;
      leave();
    };
  }, []);

  function toggleSelectionMode() {
    setSelectionMode((v) => !v);
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const hosts = await getSSHHosts();
      setRawHosts(hosts);
      hostsChanged.notify();
    } catch {
      // best-effort
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
      {
        <Pane
          area="frame"
          edge="top"
          className="flex items-center px-2 py-1 shrink-0 gap-1"
        >
          {query === undefined && (
            <SearchBox
              value={hostSearch}
              onChange={setHostSearch}
              placeholder={t("hosts.searchHosts")}
              className="flex-1"
            />
          )}

          <div className="flex items-center gap-1 shrink-0">
            <div className="flex items-center shrink-0">
              {/* Selection starts from the menu; this is the way back out. */}
              {selectionMode && (
                <button
                  title={t("hosts.exitSelectionTitle")}
                  aria-label={t("hosts.exitSelectionTitle")}
                  onClick={toggleSelectionMode}
                  className={`flex items-center justify-center size-control shrink-0 rounded-control text-link ${kit.selected}`}
                >
                  <ChecklistIcon className="size-icon" />
                </button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={`size-control ${arrangeLocked ? "text-fg-dim" : "text-accent"}`}
                title={t("hosts.arrangeUnlocked")}
                aria-label={t("hosts.arrangeUnlocked")}
                aria-pressed={!arrangeLocked}
                onClick={handleArrangeLockToggle}
              >
                <GrabberIcon className="size-icon" />
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-control ${sortKey !== "default" || pinnedFirst || !arrangeLocked ? "text-accent" : "text-fg-dim hover:text-fg"}`}
                    title={t("hosts.sortHosts")}
                  >
                    <ArrowSwitchIcon className="size-icon" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="text-small min-w-form-label"
                >
                  <DropdownMenuItem
                    onClick={() => handleSortChange("default")}
                    className="flex items-center gap-1"
                  >
                    {sortKey === "default" ? (
                      <CheckIcon className="size-3 shrink-0 text-accent" />
                    ) : (
                      <span className="size-3 shrink-0 inline-block" />
                    )}
                    {t("hosts.sortDefault")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  {(["name-asc", "name-desc"] as const).map((key) => (
                    <DropdownMenuItem
                      key={key}
                      onClick={() => handleSortChange(key)}
                      className="flex items-center gap-1"
                    >
                      {sortKey === key ? (
                        <CheckIcon className="size-3 shrink-0 text-accent" />
                      ) : (
                        <span className="size-3 shrink-0 inline-block" />
                      )}
                      {t(
                        `hosts.sort${key === "name-asc" ? "NameAsc" : "NameDesc"}`,
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  {(["ip-asc", "ip-desc"] as const).map((key) => (
                    <DropdownMenuItem
                      key={key}
                      onClick={() => handleSortChange(key)}
                      className="flex items-center gap-1"
                    >
                      {sortKey === key ? (
                        <CheckIcon className="size-3 shrink-0 text-accent" />
                      ) : (
                        <span className="size-3 shrink-0 inline-block" />
                      )}
                      {t(`hosts.sort${key === "ip-asc" ? "IpAsc" : "IpDesc"}`)}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  {(["status-online", "status-offline"] as const).map((key) => (
                    <DropdownMenuItem
                      key={key}
                      onClick={() => handleSortChange(key)}
                      className="flex items-center gap-1"
                    >
                      {sortKey === key ? (
                        <CheckIcon className="size-3 shrink-0 text-accent" />
                      ) : (
                        <span className="size-3 shrink-0 inline-block" />
                      )}
                      {t(
                        key === "status-online"
                          ? "hosts.sortOnlineFirst"
                          : "hosts.sortOfflineFirst",
                      )}
                    </DropdownMenuItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => handleSortChange("manual")}
                    className="flex items-center gap-1"
                  >
                    {sortKey === "manual" ? (
                      <CheckIcon className="size-3 shrink-0 text-accent" />
                    ) : (
                      <GrabberIcon className="size-3 shrink-0 text-fg-dim" />
                    )}
                    {t("hosts.sortManual")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem
                    checked={pinnedFirst}
                    onCheckedChange={handlePinnedFirstChange}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {t("hosts.sortPinnedFirst")}
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-control ${filterActive ? "text-accent" : "text-fg-dim hover:text-fg"}`}
                    title={t("hosts.filterHosts")}
                  >
                    <FilterIcon className="size-icon" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="text-small w-menu"
                >
                  <DropdownMenuItem
                    disabled={!filterActive}
                    onSelect={handleFilterClear}
                    className="text-link"
                  >
                    <XIcon />
                    {t("hosts.filterClearAll")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!filterActive}
                    onSelect={() =>
                      setSmartEdit({
                        folder: null,
                        rules: filtersToRules(filterState),
                      })
                    }
                  >
                    <FilterIcon />
                    {t("smartFolders.saveAs")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>
                    {t("hosts.filterStatusGroup")}
                  </DropdownMenuLabel>
                  {(["online", "offline", "pinned"] as const).map((val) => (
                    <DropdownMenuCheckboxItem
                      key={val}
                      checked={filterState.status.includes(val)}
                      onCheckedChange={() => handleFilterToggle("status", val)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {t(
                        `hosts.filter${val.charAt(0).toUpperCase() + val.slice(1)}`,
                      )}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>
                    {t("hosts.filterAuthGroup")}
                  </DropdownMenuLabel>
                  {sshAuthProviders.providers.map((option) => (
                    <DropdownMenuCheckboxItem
                      key={option.type}
                      checked={filterState.authType.includes(option.type)}
                      onCheckedChange={() =>
                        handleFilterToggle("authType", option.type)
                      }
                      onSelect={(e) => e.preventDefault()}
                    >
                      {option.editorTitleKey
                        ? t(option.editorTitleKey)
                        : t(option.labelKey, { defaultValue: option.type })}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>
                    {t("hosts.filterProtocolGroup")}
                  </DropdownMenuLabel>
                  {[
                    { id: "ssh", label: t("hosts.filterProtocolSsh") },
                    ...hostProtocols.map((protocol) => ({
                      id: protocol.id,
                      label: t(protocol.titleKey),
                    })),
                  ].map(({ id, label }) => (
                    <DropdownMenuCheckboxItem
                      key={id}
                      checked={filterState.protocol.includes(id)}
                      onCheckedChange={() => handleFilterToggle("protocol", id)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {label}
                    </DropdownMenuCheckboxItem>
                  ))}
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel>
                    {t("hosts.filterFeaturesGroup")}
                  </DropdownMenuLabel>
                  {hostSwitchPlugins.map((plugin) => (
                    <DropdownMenuCheckboxItem
                      key={plugin.id}
                      checked={filterState.features.includes(plugin.id)}
                      onCheckedChange={() =>
                        handleFilterToggle("features", plugin.id)
                      }
                      onSelect={(e) => e.preventDefault()}
                    >
                      {pluginName(t, plugin)}
                    </DropdownMenuCheckboxItem>
                  ))}
                  {allTags.length > 0 && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuLabel>
                        {t("hosts.filterTagsGroup")}
                      </DropdownMenuLabel>
                      {allTags.map((tag) => (
                        <DropdownMenuCheckboxItem
                          key={tag}
                          checked={filterState.tags.includes(tag)}
                          onCheckedChange={() =>
                            handleFilterToggle("tags", tag)
                          }
                          onSelect={(e) => e.preventDefault()}
                        >
                          {tag}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className={`size-control ${groupKey !== "folder" || selectionMode ? "text-accent" : "text-fg-dim hover:text-fg"}`}
                    title={t("hosts.moreActions")}
                  >
                    <KebabHorizontalIcon className="size-icon" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className="text-small min-w-menu"
                >
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger>
                      <StackIcon className="size-icon shrink-0" />
                      {t("hosts.groupBy")}
                      {groupKey !== "folder" && (
                        <span className="ms-auto text-link">
                          {t(
                            `hosts.GroupBy${groupKey.charAt(0).toUpperCase() + groupKey.slice(1)}`,
                          )}
                        </span>
                      )}
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="text-small min-w-form-label">
                      {(
                        [
                          ["folder", "GroupByFolder"],
                          ["tag", "GroupByTag"],
                          ["status", "GroupByStatus"],
                          ["protocol", "GroupByProtocol"],
                          ["auth", "GroupByAuth"],
                        ] as const
                      ).map(([key, label]) => (
                        <DropdownMenuItem
                          key={key}
                          onClick={() => handleGroupChange(key)}
                          className="flex items-center gap-1"
                        >
                          {groupKey === key ? (
                            <CheckIcon className="size-3 shrink-0 text-accent" />
                          ) : (
                            <span className="size-3 shrink-0 inline-block" />
                          )}
                          {t(`hosts.${label}`)}
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("hosts:create-folder"),
                      )
                    }
                  >
                    <FileDirectoryIcon className="size-icon" />
                    {t("hosts.newFolder")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => setSmartEdit({ folder: null })}
                  >
                    <FilterIcon className="size-icon" />
                    {t("smartFolders.new")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent("hosts:expand-all"))
                    }
                  >
                    <UnfoldIcon className="size-icon" />
                    {t("hosts.expandAll")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("hosts:collapse-all"),
                      )
                    }
                  >
                    <FoldIcon className="size-icon" />
                    {t("hosts.collapseAll")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={toggleSelectionMode}
                    className={selectionMode ? "text-link" : ""}
                  >
                    <ChecklistIcon className="size-icon" />
                    {selectionMode
                      ? t("hosts.exitSelectionTitle")
                      : t("hosts.selectHosts")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("host-manager:edit-defaults", {
                          detail: { level: "user" },
                        }),
                      )
                    }
                  >
                    <SlidersIcon className="size-icon" />
                    {t("hostDefaults.menuMyDefaults")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => openSettingsPage("host-list")}
                  >
                    <SlidersIcon className="size-icon" />
                    {t("settings.openHostList")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={handleRefresh}
                    disabled={refreshing}
                  >
                    <RefreshIcon
                      busy={Boolean(refreshing)}
                      className="size-icon"
                    />
                    {t("hosts.refreshBtn2")}
                  </DropdownMenuItem>
                  {hasImportMenu && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <UploadIcon className="size-icon shrink-0" />
                        {t("hosts.importExportBtn")}
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="text-small min-w-form-label">
                        {importMenuItems.map((item) => {
                          const Icon = item.icon
                            ? pluginIcon(item.icon)
                            : undefined;
                          return (
                            <DropdownMenuItem
                              key={item.actionId}
                              onClick={() =>
                                void invokeAction(item.actionId).catch(
                                  (error: unknown) =>
                                    console.error(
                                      `[actions] ${item.actionId} failed`,
                                      error,
                                    ),
                                )
                              }
                            >
                              {Icon && <Icon className="size-icon" />}
                              {t(item.titleKey)}
                            </DropdownMenuItem>
                          );
                        })}
                        <ComponentSlot
                          slotId="hosts.importMenu"
                          props={{ hosts: rawHosts }}
                        />
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {query === undefined && (
              <div
                className={`flex items-center shrink-0 ${kit.pickedBox} ${hostPolicy.manualCreate ? "" : "hidden"}`}
              >
                <AddButton
                  compact
                  label={t("hosts.addHost")}
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("host-manager:add-host"),
                    )
                  }
                />
              </div>
            )}
          </div>
        </Pane>
      }

      {active && (
        <div className="flex flex-col flex-1 min-h-0">
          <SidebarTree
            children={rows}
            onSmartFolder={(id, action) => void handleSmartFolder(id, action)}
            onOpenTab={(host, type, options) => {
              onOpenTab(host, type, options);
              if (sidebarPrefs.display.closeOnOpen) onCloseSidebar?.();
            }}
            onEditHost={onEditHost}
            onShareHost={(host) => {
              requestShare({ host });
              tabs.openSingletonTab("hosts");
            }}
            query={(query ?? hostSearch).trim().toLowerCase()}
            selectionMode={selectionMode}
            onToggleSelectionMode={toggleSelectionMode}
            loading={loading}
            arrangeLocked={arrangeLocked}
            density={sidebarPrefs.display.density}
            trayTrigger={sidebarPrefs.display.trayTrigger}
            showTags={sidebarPrefs.display.showTags}
            openOnDoubleClick={sidebarPrefs.display.openOnDoubleClick}
            showFolderPaths={sidebarPrefs.display.showFolderPaths}
            rowFields={sidebarPrefs.display}
            striped={sidebarPrefs.display.stripedRows}
            hostClickBehavior={sidebarPrefs.display.hostClickBehavior}
          />
        </div>
      )}

      {smartEdit && (
        <SmartFolderDialog
          folder={smartEdit.folder}
          rules={smartEdit.rules}
          hosts={rawHosts}
          onClose={() => setSmartEdit(null)}
        />
      )}

      {/* Plugins mount their own host-list dialogs here. */}
      <ComponentSlot
        slotId="hosts.panel"
        props={{ hosts: rawHosts, onHostsChanged: setRawHosts }}
      />
    </div>
  );
}

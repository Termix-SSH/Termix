import { lazyPart } from "@/lib/lazy-part";
import { RefreshIcon } from "@/components/spinner";
import {
  enabledHostProtocols,
  useHostProtocols,
} from "@/sidebar/host-protocols";
import { useSshAuthProviders } from "@/hooks/useSshAuthProviders";
import { ComponentSlot } from "@/shell/ActionSlot";
import { usePluginHostSections } from "@/settings/HostPluginSections";
import { Button } from "@/components/button";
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
import { getSSHHosts, type SSHHostWithStatus } from "@/main-axios";
import { type Host, type HostFolder, type TabType } from "@/types/ui-types";
import { useServerStatus } from "@/lib/ServerStatusContext";
import { pluginName } from "@/lib/plugin-i18n";
import {
  type HostGroupKey,
  type HostSidebarFilterState,
} from "@/types/host-sidebar-preferences";
import {
  invokeAction,
  useSettings,
  useSlotContributions,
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
  PlusIcon,
  SearchIcon,
  SlidersIcon,
  StackIcon,
  UnfoldIcon,
  UploadIcon,
  XIcon,
} from "@/components/icons";
import { toast } from "sonner";
import { SidebarTree, isFolder } from "./SidebarTree";
import { useOpenSettingsPage } from "../settings/open-settings";
import { sortHostTree, type SortKey } from "./host-sort";
import { withLiveStatus } from "./live-host-status";
import { useHostSidebarPreferences } from "./tree/hooks/useHostSidebarPreferences";
import { useArrangeLock } from "./use-arrange-lock";
import { useHostPolicy } from "./use-host-policy";
import { stripedRows } from "./striped-rows";
import { slotMenuItems } from "./slot-menu-items";
import { pluginIcon } from "../plugin-icon";

import { kit } from "@/components/kit-looks";

const HostShareModal = lazyPart(() =>
  import("./HostShareModal").then((m) => m.HostShareModal),
);
type FilterState = HostSidebarFilterState;

const DEFAULT_FILTERS: FilterState = {
  status: [],
  authType: [],
  protocol: [],
  features: [],
  tags: [],
};

type GroupKey = HostGroupKey;

function flattenHosts(folder: HostFolder): Host[] {
  const out: Host[] = [];
  for (const child of folder.children) {
    if (isFolder(child)) out.push(...flattenHosts(child));
    else out.push(child);
  }
  return out;
}

function hostGroupNames(host: Host, key: GroupKey): string[] {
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
      return [host.authType || "none"];
    default:
      return ["__none__"];
  }
}

function groupHosts(
  tree: HostFolder,
  key: GroupKey,
  labelFor: (key: GroupKey, group: string) => string,
): HostFolder {
  if (key === "folder") return tree;
  const hosts = flattenHosts(tree);
  const groups = new Map<string, Host[]>();
  for (const host of hosts) {
    for (const name of hostGroupNames(host, key)) {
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
        host.authType as FilterState["authType"][number],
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
): HostFolder {
  const active = Object.values(filters).some((arr) => arr.length > 0);
  if (!active) return folder;

  const filteredChildren = folder.children
    .map((child) => {
      if (isFolder(child)) return applyFilters(child, filters, switches);
      return hostPassesFilters(child, filters, switches) ? child : null;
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
  /** Unused since editing moved to the Manage tab. */
  onEditingChange?: (editing: boolean) => void;
  active?: boolean;
  query?: string;
  onCloseSidebar?: () => void;
}) {
  const { t } = useTranslation();
  const hostPolicy = useHostPolicy();
  const { statuses, getStatus } = useServerStatus();
  const liveHostTree = useMemo(
    () => (hostTree ? withLiveStatus(hostTree, getStatus) : undefined),
    // statuses changes identity whenever a host's status changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
  const [hostSearch, setHostSearch] = useState("");
  const openSettingsPage = useOpenSettingsPage();
  const [selectionMode, setSelectionMode] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [rawHosts, setRawHosts] = useState<SSHHostWithStatus[]>([]);
  const [shareModalHost, setShareModalHost] = useState<Host | null>(null);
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
  const allTags = [...new Set(rawHosts.flatMap((h) => h.tags ?? []))];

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
    const onChanged = () => load();
    window.addEventListener("ssh-hosts:changed", onChanged);
    window.addEventListener("hosts:refresh", onChanged);
    window.addEventListener("termix:hosts-changed", onChanged);
    return () => {
      cancelled = true;
      window.removeEventListener("ssh-hosts:changed", onChanged);
      window.removeEventListener("hosts:refresh", onChanged);
      window.removeEventListener("termix:hosts-changed", onChanged);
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
      window.dispatchEvent(new CustomEvent("termix:hosts-changed"));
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
            <div
              className={`flex flex-1 min-w-0 items-center gap-2 px-2 h-control rounded-none ${kit.hoverFill} ${kit.lineBox}`}
            >
              <SearchIcon className="size-3 text-fg-dim shrink-0" />
              <input
                value={hostSearch}
                onChange={(e) => setHostSearch(e.target.value)}
                placeholder={t("hosts.searchHosts")}
                className="flex-1 text-small bg-transparent outline-none placeholder:text-fg-dim text-fg min-w-0"
              />
              {hostSearch && (
                <button
                  type="button"
                  title={t("panel.clearSearch")}
                  aria-label={t("panel.clearSearch")}
                  onClick={() => setHostSearch("")}
                  className="text-fg-dim hover:text-fg-dim"
                >
                  <XIcon className="size-3" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-1 shrink-0">
            <div className="flex items-center shrink-0">
              {/* Selection starts from the menu; this is the way back out. */}
              {selectionMode && (
                <button
                  title={t("hosts.exitSelectionTitle")}
                  aria-label={t("hosts.exitSelectionTitle")}
                  onClick={toggleSelectionMode}
                  className={`flex items-center justify-center size-control shrink-0 text-accent ${kit.selected}`}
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
                  className="text-small min-w-menu"
                >
                  {filterActive && (
                    <>
                      <DropdownMenuItem
                        onClick={handleFilterClear}
                        className="flex items-center gap-1 text-accent"
                      >
                        <XIcon className="size-3 shrink-0" />
                        {t("hosts.filterClearAll")}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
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
                    <DropdownMenuSubTrigger className="flex items-center gap-2">
                      <StackIcon className="size-icon shrink-0" />
                      {t("hosts.groupBy")}
                      {groupKey !== "folder" && (
                        <span className="ml-auto text-accent">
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
                    <FileDirectoryIcon className="size-icon mr-2" />
                    {t("hosts.newFolder")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent("hosts:expand-all"))
                    }
                  >
                    <UnfoldIcon className="size-icon mr-2" />
                    {t("hosts.expandAll")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent("hosts:collapse-all"),
                      )
                    }
                  >
                    <FoldIcon className="size-icon mr-2" />
                    {t("hosts.collapseAll")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={toggleSelectionMode}
                    className={selectionMode ? "text-accent" : ""}
                  >
                    <ChecklistIcon className="size-icon mr-2" />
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
                    <SlidersIcon className="size-icon mr-2" />
                    {t("hostDefaults.menuMyDefaults")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => openSettingsPage("host-list")}
                  >
                    <SlidersIcon className="size-icon mr-2" />
                    {t("settings.openHostList")}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={handleRefresh}
                    disabled={refreshing}
                  >
                    <RefreshIcon
                      busy={Boolean(refreshing)}
                      className="size-icon mr-2"
                    />
                    {t("hosts.refreshBtn2")}
                  </DropdownMenuItem>
                  {hasImportMenu && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger className="flex items-center gap-2">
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
                              {Icon && <Icon className="size-icon mr-2" />}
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
                <button
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent("host-manager:add-host"),
                    )
                  }
                  title={t("hosts.addHost")}
                  aria-label={t("hosts.addHost")}
                  className={`flex items-center justify-center h-control w-control text-accent ${kit.hoverSelected}`}
                >
                  <PlusIcon className="size-icon shrink-0" />
                </button>
              </div>
            )}
          </div>
        </Pane>
      }

      {active && (
        <div className="flex flex-col flex-1 min-h-0">
          <SidebarTree
            children={
              liveHostTree
                ? groupHosts(
                    applyFilters(
                      sortHostTree(liveHostTree, sortKey, pinnedFirst),
                      filterState,
                      hostSwitches,
                    ),
                    groupKey,
                    groupLabel,
                  ).children
                : []
            }
            onOpenTab={(host, type, options) => {
              onOpenTab(host, type, options);
              if (sidebarPrefs.display.closeOnOpen) onCloseSidebar?.();
            }}
            onEditHost={onEditHost}
            onShareHost={(host) => setShareModalHost(host)}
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
            striped={stripedRows(sidebarPrefs.display)}
            hostClickBehavior={sidebarPrefs.display.hostClickBehavior}
          />
        </div>
      )}

      {shareModalHost !== null && (
        <HostShareModal
          open
          onClose={() => setShareModalHost(null)}
          host={shareModalHost}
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

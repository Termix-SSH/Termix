import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useTabs, useTranslation } from "@/app-api";
import { deleteSmartFolder } from "@/api/smart-folders-api";
import { AddButton, Button } from "@/components/button";
import { ChecklistIcon, GrabberIcon } from "@/components/icons";
import { kit } from "@/components/kit-looks";
import { Pane } from "@/components/pane";
import { SearchBox } from "@/components/search-box";
import { useConfirm } from "@/components/surface/surface-hooks";
import { requestShare } from "@/hosts/page-requests";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { smartFoldersChanged } from "@/lib/change-events";
import { lazyPart } from "@/lib/lazy-part";
import { usePluginHostSections } from "@/settings/use-plugin-host-sections";
import { ComponentSlot } from "@/shell/ActionSlot";
import type { SmartFolder, SmartRule } from "@/types/smart-folders";
import { type Host, type HostFolder, type TabType } from "@/types/ui-types";
import type { SortKey } from "./host-sort";
import {
  DEFAULT_FILTERS,
  type HostSwitches,
} from "./panel/host-filters";
import { HostFilterMenu, type ToggleFilter } from "./panel/HostFilterMenu";
import { HostPanelMenu } from "./panel/HostPanelMenu";
import { HostSortMenu } from "./panel/HostSortMenu";
import { useBarSettings } from "./panel/use-bar-settings";
import { usePanelHosts } from "./panel/use-panel-hosts";
import { useShownRows } from "./panel/use-shown-rows";
import { filtersToRules } from "./smart-folders";
import { SidebarTree } from "./tree";
import { useHostSidebarPreferences } from "./tree/hooks/useHostSidebarPreferences";
import { useArrangeLock } from "./use-arrange-lock";

const SmartFolderDialog = lazyPart(() =>
  import("./SmartFolderDialog").then((m) => m.SmartFolderDialog),
);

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
  const tabs = useTabs();
  const [hostSearch, setHostSearch] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const toggleSelectionMode = () => setSelectionMode((v) => !v);
  const { hosts, setHosts, refreshing, refresh } = usePanelHosts();
  const { preferences: prefs, update } = useHostSidebarPreferences();
  useBarSettings(prefs.display.barActions);
  const { switchPlugins, switches } = useHostSwitches();
  const { key: sortKey, pinnedFirst } = prefs.sort;
  const { groupKey, filters } = prefs;
  const { rows, smartFolders } = useShownRows({
    hostTree,
    sortKey,
    pinnedFirst,
    filters,
    groupKey,
    switches,
  });
  const smart = useSmartFolderDialog(smartFolders);
  const allTags = useMemo(
    () => [...new Set(hosts.flatMap((h) => h.tags ?? []))],
    [hosts],
  );

  const { arrangeLocked, toggleArrangeLock } = useArrangeLock(
    "hostSidebarArrangeLocked",
  );
  const sortBy = (key: SortKey) =>
    update((prev) => ({ ...prev, sort: { ...prev.sort, key } }));
  const handleArrangeLockToggle = () => {
    const unlocking = arrangeLocked;
    toggleArrangeLock();
    // Reordering under name/IP/status sort is pointless -- the tree would
    // just re-sort the row away from where it was dropped.
    if (unlocking && sortKey !== "manual") {
      sortBy("manual");
      toast.info(t("hosts.arrangeUnlockedSwitchedToManual"));
    }
  };
  const toggleFilter: ToggleFilter = (group, value) =>
    update((prev) => {
      const picked = prev.filters[group] as string[];
      const next = picked.includes(value)
        ? picked.filter((v) => v !== value)
        : [...picked, value];
      return { ...prev, filters: { ...prev.filters, [group]: next } };
    });

  return (
    <div className="relative flex flex-col flex-1 min-h-0 overflow-hidden">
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
            <HostSortMenu
              sortKey={sortKey}
              pinnedFirst={pinnedFirst}
              arranging={!arrangeLocked}
              onSort={sortBy}
              onPinnedFirst={(enabled) =>
                update((prev) => ({
                  ...prev,
                  sort: { ...prev.sort, pinnedFirst: enabled },
                }))
              }
            />
            <HostFilterMenu
              filters={filters}
              tags={allTags}
              switchPlugins={switchPlugins}
              onToggle={toggleFilter}
              onClear={() =>
                update((prev) => ({ ...prev, filters: DEFAULT_FILTERS }))
              }
              onSaveAsFolder={() => smart.create(filtersToRules(filters))}
            />
            <HostPanelMenu
              groupKey={groupKey}
              selectionMode={selectionMode}
              refreshing={refreshing}
              hosts={hosts}
              onGroup={(key) => update((prev) => ({ ...prev, groupKey: key }))}
              onNewSmartFolder={() => smart.create()}
              onToggleSelection={toggleSelectionMode}
              onRefresh={() => void refresh()}
            />
          </div>
          {query === undefined && (
            <div
              className={`flex items-center shrink-0 ${kit.pickedBox} ${hostPolicy.manualCreate ? "" : "hidden"}`}
            >
              <AddButton
                compact
                label={t("hosts.addHost")}
                onClick={() =>
                  window.dispatchEvent(new CustomEvent("host-manager:add-host"))
                }
              />
            </div>
          )}
        </div>
      </Pane>

      {active && (
        <div className="flex flex-col flex-1 min-h-0">
          <SidebarTree
            children={rows}
            onSmartFolder={(id, action) => void smart.act(id, action)}
            onOpenTab={(host, type, options) => {
              onOpenTab(host, type, options);
              if (prefs.display.closeOnOpen) onCloseSidebar?.();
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
            density={prefs.display.density}
            trayTrigger={prefs.display.trayTrigger}
            showTags={prefs.display.showTags}
            openOnDoubleClick={prefs.display.openOnDoubleClick}
            showFolderPaths={prefs.display.showFolderPaths}
            rowFields={prefs.display}
            striped={prefs.display.stripedRows}
            hostClickBehavior={prefs.display.hostClickBehavior}
          />
        </div>
      )}

      {smart.editing && (
        <SmartFolderDialog
          folder={smart.editing.folder}
          rules={smart.editing.rules}
          hosts={hosts}
          onClose={smart.close}
        />
      )}

      {/* Plugins mount their own host-list dialogs here. */}
      <ComponentSlot
        slotId="hosts.panel"
        props={{ hosts, onHostsChanged: setHosts }}
      />
    </div>
  );
}

/** The features plugins let a host switch on, to filter by. */
function useHostSwitches() {
  const switchPlugins = usePluginHostSections().filter(
    (plugin) => !!plugin.contributes?.settings?.host?.enableKey,
  );
  // As text, so the same answer keeps the same object.
  const key = JSON.stringify(
    Object.fromEntries(
      switchPlugins.map((plugin) => [
        plugin.id,
        plugin.contributes?.settings?.host?.enableKey,
      ]),
    ),
  );
  const switches = useMemo(() => JSON.parse(key) as HostSwitches, [key]);
  return { switchPlugins, switches };
}

/** The smart folder dialog, and what a smart folder row's menu does. */
function useSmartFolderDialog(folders: SmartFolder[]) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<{
    folder: SmartFolder | null;
    rules?: SmartRule[];
  } | null>(null);

  const act = async (id: number, action: "edit" | "delete") => {
    const folder = folders.find((entry) => entry.id === id);
    if (!folder) return;
    if (action === "edit") {
      setEditing({ folder });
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
  };

  return {
    editing,
    act,
    create: (rules?: SmartRule[]) => setEditing({ folder: null, rules }),
    close: () => setEditing(null),
  };
}

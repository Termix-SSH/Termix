import { hostsChanged } from "@/lib/change-events";
import { ActionSlot } from "@/shell/ActionSlot";
import { resetHostToDefaults } from "@/api/host-defaults-api";
import { PluginIcon } from "@/plugin-frame/frame-plugin-icon";
import { PluginIcon as SlotIcon } from "@/shell/plugin-icon";
import { pluginName } from "@/lib/plugin-i18n";
import { type usePluginHostSections } from "@/settings/use-plugin-host-sections";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { bulkUpdateSSHHosts } from "@/api/ssh-host-management-api";
import { type Host, type TabType } from "@/types/ui-types";
import { resolveHostTabType } from "@/registry/host-connection-tabs";
import { useTranslation } from "@/app-api";
import {
  ChevronDownIcon,
  FileDirectoryOpenFillIcon,
  PencilIcon,
  TerminalIcon,
  UndoIcon,
} from "@/components/icons";
import { toast } from "sonner";
import {
  canDeleteHost,
  canEditHost,
  canMoveHost,
} from "@/hosts/editor/host-permissions";
import { kit } from "@/components/kit-looks";

type HostSections = ReturnType<typeof usePluginHostSections>;

/** What can be done with the hosts picked in selection mode. */
export function SelectionBar({
  selectedHostIds,
  setSelectedHostIds,
  allHosts,
  allFolderPaths,
  hostSettingPlugins,
  onMoveHostsToFolder,
  onOpenTab,
  onToggleSelectionMode,
  onDelete,
  onBulkEdit,
}: {
  selectedHostIds: Set<string>;
  setSelectedHostIds: (ids: Set<string>) => void;
  allHosts: Host[];
  allFolderPaths: string[];
  hostSettingPlugins: HostSections;
  onMoveHostsToFolder: (hostIds: string[], folder: string) => void;
  onOpenTab: (host: Host, type: TabType) => void;
  onToggleSelectionMode: () => void;
  /** Asks and deletes. Answers false when the person said no. */
  onDelete: (hosts: Host[]) => Promise<boolean>;
  /** Opens the form that changes the picked hosts at once. */
  onBulkEdit: (hostIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const hostSwitchPlugins = hostSettingPlugins.filter(
    (plugin) => !!plugin.contributes?.settings?.host?.enableKey,
  );
  const picked = allHosts.filter((h) => selectedHostIds.has(String(h.id)));
  // Hosts shared to view or connect are left out of a change, not sent to fail.
  const editableIds = picked.filter(canEditHost).map((h) => Number(h.id));
  // Moving and the feature switches are the owner's alone.
  const ownIds = picked.filter(canMoveHost).map((h) => Number(h.id));
  // A lock still leaves personal settings open to the bulk form.
  const canBulkEdit = picked.some((h) =>
    canEditHost({ ...h, lock: undefined }),
  );
  const change = async (
    run: () => Promise<{ failed?: number } | void>,
    done: string,
  ) => {
    try {
      // A bulk change answers 200 even when some hosts were refused.
      const result = await run();
      if (result?.failed) throw new Error("Some hosts were not updated");
      toast.success(done);
    } catch {
      toast.error(t("hosts.bulkUpdateFailed"));
    }
    // Part of it may have been saved.
    hostsChanged.notify();
  };

  return (
    <div className="shrink-0 p-2">
      <div
        className={`px-2 py-2 flex items-center gap-1 flex-wrap rounded-card ${kit.frame} ${kit.lineBox}`}
      >
        <span className="text-small font-strong tabular-nums shrink-0">
          {t("hosts.nSelected", { count: selectedHostIds.size })}
        </span>
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control ${kit.hover}`}
          onClick={() => {
            if (selectedHostIds.size === allHosts.length)
              setSelectedHostIds(new Set());
            else setSelectedHostIds(new Set(allHosts.map((h) => h.id)));
          }}
        >
          {selectedHostIds.size === allHosts.length
            ? t("hosts.deselectAll")
            : t("hosts.selectAll")}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
              disabled={ownIds.length === 0}
            >
              {t("hosts.featuresMenu")} <ChevronDownIcon className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-small">
            {hostSwitchPlugins.flatMap((plugin) =>
              [true, false].map((value) => (
                <DropdownMenuItem
                  key={`${plugin.id}:${value}`}
                  onClick={() =>
                    void change(
                      () =>
                        bulkUpdateSSHHosts(ownIds, {
                          pluginEnable: { [plugin.id]: value },
                        }),
                      t("hosts.updatedCount", { count: ownIds.length }),
                    )
                  }
                >
                  <PluginIcon name={plugin.icon} className="size-icon me-2" />
                  {t(
                    value
                      ? "hosts.enablePluginFeature"
                      : "hosts.disablePluginFeature",
                    { name: pluginName(t, plugin) },
                  )}
                </DropdownMenuItem>
              )),
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
              disabled={editableIds.length === 0}
            >
              {t("hostDefaults.resetMenu")}{" "}
              <ChevronDownIcon className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-small">
            {[
              { id: "all", label: t("hostDefaults.resetAll") },
              { id: "core", label: t("hostDefaults.resetCore") },
              ...hostSettingPlugins.map((plugin) => ({
                id: plugin.id,
                label: pluginName(t, plugin),
              })),
            ].map((option) => (
              <DropdownMenuItem
                key={option.id}
                onClick={() =>
                  void change(
                    () =>
                      resetHostToDefaults(
                        editableIds,
                        option.id === "all"
                          ? { all: true }
                          : { namespaces: [option.id] },
                      ),
                    t("hostDefaults.resetDone", { count: editableIds.length }),
                  )
                }
              >
                <UndoIcon className="size-icon me-2" />
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
              disabled={ownIds.length === 0}
            >
              {t("hosts.moveMenu")} <ChevronDownIcon className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-small">
            <DropdownMenuItem
              onClick={() =>
                onMoveHostsToFolder(Array.from(selectedHostIds), "")
              }
            >
              <FileDirectoryOpenFillIcon className="size-icon me-2" />
              {t("hosts.noFolderOption")}
            </DropdownMenuItem>
            {allFolderPaths.map((f) => (
              <DropdownMenuItem
                key={f}
                onClick={() =>
                  onMoveHostsToFolder(Array.from(selectedHostIds), f)
                }
              >
                <FileDirectoryOpenFillIcon className="size-icon me-2" />
                {f}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
          disabled={!canBulkEdit}
          onClick={() => {
            onBulkEdit(Array.from(selectedHostIds));
            setSelectedHostIds(new Set());
            onToggleSelectionMode();
          }}
        >
          <PencilIcon className="size-3" />
          {t("bulkEdit.menu")}
        </button>
        <ActionSlot
          slotId="hosts.selectionActions"
          context={() => [Array.from(selectedHostIds)]}
          when={{ hosts: picked }}
          renderItem={(contribution, invoke) => (
            <button
              className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
              disabled={selectedHostIds.size === 0}
              onClick={() => {
                invoke();
                setSelectedHostIds(new Set());
                onToggleSelectionMode();
              }}
            >
              {contribution.icon && (
                <SlotIcon icon={contribution.icon} className="size-3" />
              )}
              {t(contribution.titleKey)}
            </button>
          )}
        />
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
          disabled={selectedHostIds.size === 0}
          onClick={() => {
            for (const host of picked) {
              const type = resolveHostTabType(host);
              if (type) onOpenTab(host, type);
            }
            setSelectedHostIds(new Set());
            onToggleSelectionMode();
          }}
        >
          <TerminalIcon className="size-3" />
          {t("hosts.connectSelected")}
        </button>
        {picked.every(canDeleteHost) && (
          <button
            className="text-small text-error hover:text-error px-1 py-1 rounded-control disabled:opacity-40"
            disabled={picked.length === 0}
            onClick={() => {
              void onDelete(picked).then((deleted) => {
                if (deleted) setSelectedHostIds(new Set());
              });
            }}
          >
            {t("hosts.deleteSelected")}
          </button>
        )}
        <div className="flex-1" />
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control ${kit.hover}`}
          onClick={() => {
            onToggleSelectionMode();
            setSelectedHostIds(new Set());
          }}
        >
          {t("hosts.cancelSelection")}
        </button>
      </div>
    </div>
  );
}

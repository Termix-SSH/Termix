import { hostsChanged } from "@/lib/change-events";
import { ActionSlot } from "@/shell/ActionSlot";
import { resetHostToDefaults } from "@/api/host-defaults-api";
import { PluginIcon } from "@/lib/plugin-icon";
import { pluginName } from "@/lib/plugin-i18n";
import { type usePluginHostSections } from "@/settings/HostPluginSections";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { bulkUpdateSSHHosts, deleteSSHHost } from "@/main-axios";
import { type Host, type TabType } from "@/types/ui-types";
import { resolveHostTabType } from "@/lib/host-connection-tabs";
import { useTranslation } from "@/app-api";
import {
  ChevronDownIcon,
  DownloadIcon,
  FileDirectoryOpenFillIcon,
  PencilIcon,
  TerminalIcon,
  UndoIcon,
} from "@/components/icons";
import { toast } from "sonner";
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
  setConfirmDialog,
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
  setConfirmDialog: (request: {
    message: string;
    onConfirm: () => Promise<void> | void;
  }) => void;
  /** Opens the form that changes the picked hosts at once. */
  onBulkEdit: (hostIds: string[]) => void;
}) {
  const { t } = useTranslation();
  const hostSwitchPlugins = hostSettingPlugins.filter(
    (plugin) => !!plugin.contributes?.settings?.host?.enableKey,
  );

  return (
    <div className="absolute bottom-4 inset-x-3 z-50">
      <div
        className={`px-2 py-2 flex items-center gap-1 flex-wrap ${kit.frame} ${kit.dialogShadow} ${kit.lineBox}`}
      >
        <span className="text-small font-strong tabular-nums shrink-0">
          {t("hosts.nSelected", { count: selectedHostIds.size })}
        </span>
        <div className={`w-1 h-4 mx-0 ${kit.lineFill}`} />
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
              disabled={selectedHostIds.size === 0}
            >
              {t("hosts.featuresMenu")} <ChevronDownIcon className="size-3" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="text-small">
            {hostSwitchPlugins.flatMap((plugin) =>
              [true, false].map((value) => (
                <DropdownMenuItem
                  key={`${plugin.id}:${value}`}
                  onClick={async () => {
                    const ids = Array.from(selectedHostIds).map(Number);
                    try {
                      await bulkUpdateSSHHosts(ids, {
                        pluginEnable: { [plugin.id]: value },
                      });
                      hostsChanged.notify();
                      toast.success(
                        t("hosts.updatedCount", { count: ids.length }),
                      );
                    } catch {
                      toast.error(t("hosts.bulkUpdateFailed"));
                    }
                  }}
                >
                  <PluginIcon name={plugin.icon} className="size-icon mr-2" />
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
              disabled={selectedHostIds.size === 0}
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
                onClick={async () => {
                  const ids = Array.from(selectedHostIds).map(Number);
                  try {
                    await resetHostToDefaults(
                      ids,
                      option.id === "all"
                        ? { all: true }
                        : { namespaces: [option.id] },
                    );
                    hostsChanged.notify();
                    toast.success(
                      t("hostDefaults.resetDone", { count: ids.length }),
                    );
                  } catch {
                    toast.error(t("hosts.bulkUpdateFailed"));
                  }
                }}
              >
                <UndoIcon className="size-icon mr-2" />
                {option.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
              disabled={selectedHostIds.size === 0}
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
              <FileDirectoryOpenFillIcon className="size-icon mr-2" />
              {t("hosts.noFolderOption")}
            </DropdownMenuItem>
            {allFolderPaths.map((f) => (
              <DropdownMenuItem
                key={f}
                onClick={() =>
                  onMoveHostsToFolder(Array.from(selectedHostIds), f)
                }
              >
                <FileDirectoryOpenFillIcon className="size-icon mr-2" />
                {f}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
          disabled={selectedHostIds.size === 0}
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
              <DownloadIcon className="size-3" />
              {t(contribution.titleKey)}
            </button>
          )}
        />
        <button
          className={`text-small text-fg-dim hover:text-fg px-1 py-1 rounded-control flex items-center gap-1 disabled:opacity-40 ${kit.hover}`}
          disabled={selectedHostIds.size === 0}
          onClick={() => {
            const selectedHosts = allHosts.filter((h) =>
              selectedHostIds.has(String(h.id)),
            );
            for (const host of selectedHosts) {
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
        <button
          className="text-small text-error hover:text-error px-1 py-1 rounded-control disabled:opacity-40"
          disabled={selectedHostIds.size === 0}
          onClick={() => {
            setConfirmDialog({
              message: t("hosts.deleteHostsConfirm", {
                count: selectedHostIds.size,
              }),
              onConfirm: async () => {
                const ids = Array.from(selectedHostIds);
                const results = await Promise.allSettled(
                  ids.map((id) => deleteSSHHost(Number(id))),
                );
                const succeeded = results.filter(
                  (r) => r.status === "fulfilled",
                ).length;
                const failed = results.filter(
                  (r) => r.status === "rejected",
                ).length;
                setSelectedHostIds(new Set());
                hostsChanged.notify();
                if (succeeded > 0)
                  toast.success(t("hosts.deletedCount", { count: succeeded }));
                if (failed > 0)
                  toast.error(
                    t("hosts.failedToDeleteCount", { count: failed }),
                  );
              },
            });
          }}
        >
          {t("hosts.deleteSelected")}
        </button>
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

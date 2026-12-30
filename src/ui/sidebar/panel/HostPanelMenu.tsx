import { useTranslation } from "@/app-api";
import type { SSHHostWithStatus } from "@/api/types";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  ChecklistIcon,
  FileDirectoryIcon,
  FilterIcon,
  FoldIcon,
  KebabHorizontalIcon,
  SlidersIcon,
  StackIcon,
  UnfoldIcon,
} from "@/components/icons";
import { RefreshIcon } from "@/components/spinner";
import { useOpenSettingsPage } from "@/hooks/use-open-settings-page";
import type { HostGroupKey } from "@/types/host-sidebar-preferences";
import { ImportSubMenu } from "./ImportSubMenu";
import { MenuTick } from "./MenuTick";

const GROUPINGS = [
  ["folder", "hosts.GroupByFolder"],
  ["tag", "hosts.GroupByTag"],
  ["status", "hosts.GroupByStatus"],
  ["protocol", "hosts.GroupByProtocol"],
  ["auth", "hosts.GroupByAuth"],
] as const;

const send = (name: string, detail?: unknown) =>
  window.dispatchEvent(new CustomEvent(name, { detail }));

function GroupBySubMenu({
  groupKey,
  onGroup,
}: {
  groupKey: HostGroupKey;
  onGroup: (key: HostGroupKey) => void;
}) {
  const { t } = useTranslation();
  const picked = GROUPINGS.find(([key]) => key === groupKey);
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <StackIcon className="size-icon shrink-0" />
        {t("hosts.groupBy")}
        {groupKey !== "folder" && picked && (
          <span className="ms-auto text-link">{t(picked[1])}</span>
        )}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="text-small min-w-form-label">
        {GROUPINGS.map(([key, label]) => (
          <DropdownMenuItem
            key={key}
            onClick={() => onGroup(key)}
            className="flex items-center gap-1"
          >
            <MenuTick picked={groupKey === key} />
            {t(label)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The panel's three dot menu. */
export function HostPanelMenu({
  groupKey,
  selectionMode,
  refreshing,
  hosts,
  onGroup,
  onNewSmartFolder,
  onToggleSelection,
  onRefresh,
}: {
  groupKey: HostGroupKey;
  selectionMode: boolean;
  refreshing: boolean;
  hosts: SSHHostWithStatus[];
  onGroup: (key: HostGroupKey) => void;
  onNewSmartFolder: () => void;
  onToggleSelection: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const openSettingsPage = useOpenSettingsPage();
  const changed = groupKey !== "folder" || selectionMode;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`size-control ${changed ? "text-accent" : "text-fg-dim hover:text-fg"}`}
          title={t("hosts.moreActions")}
        >
          <KebabHorizontalIcon className="size-icon" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="text-small min-w-menu">
        <GroupBySubMenu groupKey={groupKey} onGroup={onGroup} />
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => send("hosts:create-folder")}>
          <FileDirectoryIcon className="size-icon" />
          {t("hosts.newFolder")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onNewSmartFolder}>
          <FilterIcon className="size-icon" />
          {t("smartFolders.new")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => send("hosts:expand-all")}>
          <UnfoldIcon className="size-icon" />
          {t("hosts.expandAll")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => send("hosts:collapse-all")}>
          <FoldIcon className="size-icon" />
          {t("hosts.collapseAll")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={onToggleSelection}
          className={selectionMode ? "text-link" : ""}
        >
          <ChecklistIcon className="size-icon" />
          {t(selectionMode ? "hosts.exitSelectionTitle" : "hosts.selectHosts")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => send("host-manager:edit-defaults", { level: "user" })}
        >
          <SlidersIcon className="size-icon" />
          {t("hostDefaults.menuMyDefaults")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => openSettingsPage("host-list")}>
          <SlidersIcon className="size-icon" />
          {t("settings.openHostList")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onRefresh} disabled={refreshing}>
          <RefreshIcon busy={refreshing} className="size-icon" />
          {t("hosts.refreshBtn2")}
        </DropdownMenuItem>
        <ImportSubMenu hosts={hosts} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

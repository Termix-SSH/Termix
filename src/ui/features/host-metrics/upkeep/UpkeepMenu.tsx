import { invokeAction, useHosts, useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  DownloadIcon,
  KebabHorizontalIcon,
  StopIcon,
  SyncIcon,
} from "@/components/icons";
import { canMaintain } from "./upkeep-hosts";

/** The host's updates, restart and shut down on the stats page. */
export function UpkeepMenu(props: { host: { id: number } | null | undefined }) {
  const { t } = useTranslation();
  const { hosts } = useHosts();
  const host = hosts.find((entry) => Number(entry.id) === props.host?.id);
  if (!host || !canMaintain(host)) return null;
  const open = (action: string) =>
    void invokeAction(`host-metrics.${action}`, [host.id]);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton variant="ghost" label={t("upkeep.menu.label")}>
          <KebabHorizontalIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => open("updates")}>
          <DownloadIcon />
          {t("upkeep.menu.updates")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open("restart")}>
          <SyncIcon />
          {t("upkeep.menu.restart")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => open("shutdown")}>
          <StopIcon />
          {t("upkeep.menu.shutdown")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

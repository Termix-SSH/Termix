import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  DownloadIcon,
  FileDirectoryIcon,
  PencilIcon,
  PeopleIcon,
  PlugIcon,
  TagIcon,
  TrashIcon,
} from "@/components/icons";
import { canDeleteHost, canShareHost } from "@/hosts/editor/host-permissions";
import { usePermissions } from "@/hooks/use-permissions";
import { ActionSlot } from "@/shell/ActionSlot";
import { useShell } from "@/shell/controller/shell-context";
import type { Host } from "@/types/ui-types";
import { keyOf } from "../host-columns";
import { requestBulkEdit } from "../page-requests";

/** What can be done with the ticked hosts. */
export function SelectionMenu({
  chosen,
  onChangeField,
  onShare,
  onDelete,
}: {
  chosen: Host[];
  onChangeField: (field: "folder" | "tag") => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const connectHost = useShell((shell) => shell.tabs.connectHost);
  const { has } = usePermissions();
  // Moving, tagging and deleting all change the host itself.
  const owned = chosen.every(canDeleteHost);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("hostsPage.selected", { count: chosen.length })}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          onSelect={() => chosen.forEach((h) => connectHost(h))}
        >
          <PlugIcon />
          {t("common.connect")}
        </DropdownMenuItem>
        {has("hosts.edit") && (
          <DropdownMenuItem
            onSelect={() =>
              requestBulkEdit({ hostIds: chosen.map((h) => h.id) })
            }
          >
            <PencilIcon />
            {t("bulkEdit.menu")}
          </DropdownMenuItem>
        )}
        {owned && (
          <>
            <DropdownMenuItem onSelect={() => onChangeField("folder")}>
              <FileDirectoryIcon />
              {t("hostsPage.move")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onChangeField("tag")}>
              <TagIcon />
              {t("hostsPage.addTag")}
            </DropdownMenuItem>
          </>
        )}
        {chosen.every(canShareHost) && (
          <DropdownMenuItem onSelect={onShare}>
            <PeopleIcon />
            {t("hosts.shareHost")}
          </DropdownMenuItem>
        )}
        <ActionSlot
          slotId="hosts.selectionActions"
          context={() => [chosen.map(keyOf)]}
          when={{ hosts: chosen }}
          renderItem={(item, invoke) => {
            const Icon = item.icon ?? DownloadIcon;
            return (
              <DropdownMenuItem onSelect={invoke}>
                <Icon />
                {t(item.titleKey)}
              </DropdownMenuItem>
            );
          }}
        />
        {owned && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onDelete}>
              <TrashIcon />
              {t("common.delete")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

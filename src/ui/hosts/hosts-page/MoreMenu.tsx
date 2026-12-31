import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { SearchIcon, SyncIcon, TrashIcon } from "@/components/icons";
import { usePermissions } from "@/hooks/use-permissions";
import { ActionSlot, ComponentSlot } from "@/shell/ActionSlot";
import type { Host } from "@/types/ui-types";
import { requestScan, requestSources } from "../page-requests";

/** Import, export, scanning, sources and the trash. */
export function MoreMenu({
  hosts,
  onTrash,
}: {
  hosts: Host[];
  onTrash: () => void;
}) {
  const { t } = useTranslation();
  const { has } = usePermissions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("hostsPage.more")}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <ActionSlot
          slotId="hosts.importMenu"
          renderItem={(item, invoke) => {
            const Icon = item.icon;
            return (
              <>
                {/* Export and backup follow the imports. */}
                {item.actionId === "import-export.export" && (
                  <DropdownMenuSeparator />
                )}
                <DropdownMenuItem onSelect={invoke}>
                  {Icon && <Icon />}
                  {t(item.titleKey)}
                </DropdownMenuItem>
              </>
            );
          }}
        />
        <ComponentSlot slotId="hosts.importMenu" props={{ hosts }} />
        {has("network.scan") && (
          <DropdownMenuItem onSelect={requestScan}>
            <SearchIcon />
            {t("hostsPage.findOnNetwork")}
          </DropdownMenuItem>
        )}
        {has("hosts.create") && (
          <>
            <DropdownMenuSeparator className="first:hidden" />
            <DropdownMenuItem onSelect={() => requestSources({ view: "list" })}>
              <SyncIcon />
              {t("hostSources.title")}
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator className="first:hidden" />
        <DropdownMenuItem onSelect={onTrash}>
          <TrashIcon />
          {t("hostsPage.trash")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

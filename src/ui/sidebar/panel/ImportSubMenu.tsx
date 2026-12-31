import { invokeAction, useSlotContributions, useTranslation } from "@/app-api";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/dropdown-menu";
import { UploadIcon } from "@/components/icons";
import type { SSHHostWithStatus } from "@/api/types";
import { ComponentSlot } from "@/shell/ActionSlot";
import { pluginIcon } from "@/shell/plugin-icon-component";
import { slotMenuItems } from "../slot-menu-items";

/** What plugins add for importing and exporting hosts, when any do. */
export function ImportSubMenu({ hosts }: { hosts: SSHHostWithStatus[] }) {
  const { t } = useTranslation();
  const contributions = useSlotContributions("hosts.importMenu");
  if (contributions.length === 0) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <UploadIcon className="size-icon shrink-0" />
        {t("hosts.importExportBtn")}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="text-small min-w-form-label">
        {slotMenuItems(contributions).map((item) => {
          const Icon = item.icon ? pluginIcon(item.icon) : undefined;
          return (
            <DropdownMenuItem
              key={item.actionId}
              onClick={() =>
                void invokeAction(item.actionId).catch((error: unknown) =>
                  console.error(`[actions] ${item.actionId} failed`, error),
                )
              }
            >
              {Icon && <Icon className="size-icon" />}
              {t(item.titleKey)}
            </DropdownMenuItem>
          );
        })}
        <ComponentSlot slotId="hosts.importMenu" props={{ hosts }} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

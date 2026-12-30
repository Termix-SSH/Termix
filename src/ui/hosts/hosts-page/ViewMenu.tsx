import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import type { TableColumn } from "@/components/table";
import { usePermissions } from "@/hooks/use-permissions";
import type { Host } from "@/types/ui-types";
import type { Attention } from "./use-attention";
import type { ViewSettings } from "./use-view-settings";

/** Grouping, the hosts that need attention and which columns show. */
export function ViewMenu({
  view,
  attention,
  onAttention,
  mobile,
  columns,
  onlineHeader,
  fieldNames,
}: {
  view: ViewSettings;
  attention: Attention;
  onAttention: (attention: Attention) => void;
  mobile: boolean;
  columns: TableColumn<Host>[];
  /** Null without an online history to show. */
  onlineHeader: ReactNode;
  fieldNames: string[];
}) {
  const { t } = useTranslation();
  const { has } = usePermissions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{t("hostsPage.view")}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuCheckboxItem
          checked={view.group}
          onCheckedChange={view.setGroup}
        >
          {t("hostsPage.group")}
        </DropdownMenuCheckboxItem>
        {has("host-metrics.use") &&
          (["updates", "restart"] as const).map((id) => (
            <DropdownMenuCheckboxItem
              key={id}
              checked={attention === id}
              onCheckedChange={(v) => onAttention(v ? id : null)}
            >
              {t(`hostsPage.only.${id}`)}
            </DropdownMenuCheckboxItem>
          ))}
        {!mobile && (
          <>
            {columns.map((c) => (
              <DropdownMenuCheckboxItem
                key={c.id}
                checked={!view.hidden.has(c.id)}
                onCheckedChange={(v) => view.showColumn(c.id, v)}
              >
                {c.header}
              </DropdownMenuCheckboxItem>
            ))}
            {onlineHeader && (
              <DropdownMenuCheckboxItem
                checked={view.showOnline}
                onCheckedChange={view.setShowOnline}
              >
                {onlineHeader}
              </DropdownMenuCheckboxItem>
            )}
            {fieldNames.length > 0 && <DropdownMenuSeparator />}
            {fieldNames.map((name) => (
              <DropdownMenuCheckboxItem
                key={`field:${name}`}
                checked={view.fields.includes(name.toLowerCase())}
                onCheckedChange={(on) => view.showField(name.toLowerCase(), on)}
              >
                {name}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

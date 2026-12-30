import { useTranslation } from "@/app-api";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/dropdown-menu";
import { CheckIcon, GrabberIcon } from "@/components/icons";
import type { SortKey } from "../host-sort";
import { MenuTick } from "./MenuTick";

const SORT_GROUPS = [
  [
    ["name-asc", "hosts.sortNameAsc"],
    ["name-desc", "hosts.sortNameDesc"],
  ],
  [
    ["ip-asc", "hosts.sortIpAsc"],
    ["ip-desc", "hosts.sortIpDesc"],
  ],
  [
    ["status-online", "hosts.sortOnlineFirst"],
    ["status-offline", "hosts.sortOfflineFirst"],
  ],
] as const;

export function SortMenuItems({
  sortKey,
  pinnedFirst,
  onSort,
  onPinnedFirst,
}: {
  sortKey: SortKey;
  pinnedFirst: boolean;
  onSort: (key: SortKey) => void;
  onPinnedFirst: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <DropdownMenuItem
        onClick={() => onSort("default")}
        className="flex items-center gap-1"
      >
        <MenuTick picked={sortKey === "default"} />
        {t("hosts.sortDefault")}
      </DropdownMenuItem>
      {SORT_GROUPS.map((group) => (
        <div key={group[0][0]} className="contents">
          <DropdownMenuSeparator />
          {group.map(([key, label]) => (
            <DropdownMenuItem
              key={key}
              onClick={() => onSort(key)}
              className="flex items-center gap-1"
            >
              <MenuTick picked={sortKey === key} />
              {t(label)}
            </DropdownMenuItem>
          ))}
        </div>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem
        onClick={() => onSort("manual")}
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
        onCheckedChange={onPinnedFirst}
        onSelect={(event) => event.preventDefault()}
      >
        {t("hosts.sortPinnedFirst")}
      </DropdownMenuCheckboxItem>
    </>
  );
}

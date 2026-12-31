import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ArrowSwitchIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import type { SortKey } from "../host-sort";

// The entries load after the first screen, out of the first page load.
const Items = lazyPart(() =>
  import("./SortMenuItems").then((m) => m.SortMenuItems),
);

export function HostSortMenu({
  sortKey,
  pinnedFirst,
  arranging,
  onSort,
  onPinnedFirst,
}: {
  sortKey: SortKey;
  pinnedFirst: boolean;
  arranging: boolean;
  onSort: (key: SortKey) => void;
  onPinnedFirst: (enabled: boolean) => void;
}) {
  const { t } = useTranslation();
  const changed = sortKey !== "default" || pinnedFirst || arranging;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`size-control ${changed ? "text-accent" : "text-fg-dim hover:text-fg"}`}
          title={t("hosts.sortHosts")}
        >
          <ArrowSwitchIcon className="size-icon" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="text-small min-w-form-label"
      >
        <Items
          sortKey={sortKey}
          pinnedFirst={pinnedFirst}
          onSort={onSort}
          onPinnedFirst={onPinnedFirst}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

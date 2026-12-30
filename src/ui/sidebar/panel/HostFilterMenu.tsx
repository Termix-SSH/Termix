import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { FilterIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import type { FilterMenuProps } from "./FilterMenuItems";
import { filtersActive } from "./host-filters";

export type { ToggleFilter } from "./FilterMenuItems";

// The entries load after the first screen, out of the first page load.
const Items = lazyPart(() =>
  import("./FilterMenuItems").then((m) => m.FilterMenuItems),
);

export function HostFilterMenu(props: FilterMenuProps) {
  const { t } = useTranslation();
  const active = filtersActive(props.filters);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={`size-control ${active ? "text-accent" : "text-fg-dim hover:text-fg"}`}
          title={t("hosts.filterHosts")}
        >
          <FilterIcon className="size-icon" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="text-small w-menu">
        <Items {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

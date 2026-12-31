import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { ChevronDownIcon } from "@/components/icons";
import type { SortKey } from "@/sidebar/host-sort";
import type { GridCard } from "./dashboard-layout";
import { HOST_SORTS, hostShowFor, hostSortFor } from "./hosts-card-config";

/** Which hosts the card lists, and in what order. */
export function HostsCardMenu({
  card,
  onConfig,
}: {
  card: GridCard;
  onConfig: (config: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const show = hostShowFor(card);
  const sorts = Object.keys(HOST_SORTS) as SortKey[];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost">
          {t(show === "all" ? "dashboard.hosts.all" : "dashboard.hosts.pinned")}
          <ChevronDownIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t("dashboard.hosts.show")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={show}
          onValueChange={(value) => onConfig({ ...card.config, show: value })}
        >
          <DropdownMenuRadioItem value="pinned">
            {t("dashboard.hosts.pinned")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="all">
            {t("dashboard.hosts.all")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {show === "all" && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("dashboard.hosts.sort")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={hostSortFor(card)}
              onValueChange={(value) =>
                onConfig({ ...card.config, sort: value })
              }
            >
              {sorts.map((key) => (
                <DropdownMenuRadioItem key={key} value={key}>
                  {t(HOST_SORTS[key] ?? "")}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useTranslation } from "@/app-api";
import { Button } from "@/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { KebabHorizontalIcon } from "@/components/icons";
import { lazyPart } from "@/lib/lazy-part";
import type { PanelMenuProps } from "./PanelMenuItems";

// The entries load after the first screen, out of the first page load.
const Items = lazyPart(() =>
  import("./PanelMenuItems").then((m) => m.PanelMenuItems),
);

/** The panel's three dot menu. */
export function HostPanelMenu(props: PanelMenuProps) {
  const { t } = useTranslation();
  const changed = props.groupKey !== "folder" || props.selectionMode;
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
        <Items {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useId, useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { BellIcon } from "@/components/icons";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { RailBadge } from "@/features/classic-layout/sidebar/RailBadge";
import type { RailItemDef } from "@/sidebar/rail-items";
import { usePanels } from "../panel-registry";
import { useShellController } from "../controller/ShellControllerProvider";

/**
 * The bell at the sidebar foot. It opens the alerts panel as a small menu;
 * anything in it marked data-menu-close closes the menu when clicked.
 */
export function BellButton({ item }: { item: RailItemDef }) {
  const { t } = useTranslation();
  const { callbacks } = useShellController();
  const [open, setOpen] = useState(false);
  const panel = usePanels().find((entry) => entry.id === item.id);
  const nameId = useId();
  const label = t("features.alerts.nav.alerts");

  const button = (
    <IconButton
      className="relative"
      label={label}
      aria-labelledby={nameId}
      onClick={panel ? undefined : () => callbacks.openRailView(item.id)}
    >
      <BellIcon />
      <span id={nameId} className="pointer-events-none absolute inset-0">
        <span className="sr-only">{label}</span>{" "}
        {item.useBadge && (
          <RailBadge useBadge={item.useBadge} className="top-0 right-0" />
        )}
      </span>
    </IconButton>
  );
  if (!panel) return button;
  const Panel = panel.component;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{button}</PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        aria-label={label}
        className="overflow-hidden p-0"
        onClick={(event) => {
          const target = event.target as Element;
          if (
            target.closest("[data-menu-close]") &&
            !target.closest("[aria-haspopup]")
          )
            setOpen(false);
        }}
      >
        <Panel
          active={open}
          placement="right"
          shell={callbacks}
          setEditing={() => {}}
        />
      </PopoverContent>
    </Popover>
  );
}

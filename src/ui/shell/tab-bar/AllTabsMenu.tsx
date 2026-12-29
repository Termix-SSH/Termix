import { useEffect, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { closeRowProps, focusNextRow } from "@/components/close-row";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import { RowEndButton } from "@/components/frame-kit";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "@/components/icons";
import { useActionSlot } from "@/hooks/use-action-slot";
import { questionAsked } from "@/components/surface/surface-hooks";
import { cn } from "@/lib/utils";
import { invokeAction } from "@/registry/action-registry";
import { TABS_MENU_SLOT } from "@/shell/tabs-menu-slot";
import { tabIcon } from "@/shell/tabUtils";
import type { Tab } from "@/types/ui-types";
import { CarefulMark } from "@/components/careful-mark";
import { TabColorMark } from "./TabColorMark";
import { tabNumber } from "./tab-number";

/** The button keeps its press, or the menu item would click itself. */
const stopPress = (event: React.PointerEvent) => event.stopPropagation();

/**
 * Every open tab in a list, to go to one or close several in a row. The list
 * stays open until the last tab that can close is gone.
 */
export function AllTabsMenu({
  tabs,
  activeTabId,
  bottom,
  showTabNumbers,
  onSetActiveTab,
  onCloseTab,
}: {
  tabs: Tab[];
  activeTabId: string;
  bottom: boolean;
  showTabNumbers?: boolean;
  onSetActiveTab: (id: string) => void;
  /** May return a promise that ends once the tab closed or stayed. */
  onCloseTab: (id: string) => unknown;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const more = useActionSlot(TABS_MENU_SLOT);
  const button = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);

  // A tab that asks before it closes must not be asked under the menu.
  useEffect(() => {
    if (!open) return;
    return questionAsked.subscribe(() => {
      asked.current = true;
      setOpen(false);
    });
  }, [open]);

  const closable = tabs.filter((tab) => tab.type !== "dashboard").length;
  const before = useRef(closable);
  useEffect(() => {
    if (before.current > 0 && closable === 0) setOpen(false);
    before.current = closable;
  }, [closable]);

  const close = async (id: string) => {
    await onCloseTab(id);
    if (!asked.current) return;
    // The question took the menu's place, so the focus goes to its button.
    setTimeout(() => {
      if (document.activeElement === document.body) button.current?.focus();
    });
  };

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(next) => {
        asked.current = false;
        setOpen(next);
      }}
    >
      <DropdownMenuTrigger asChild>
        <IconButton ref={button} label={t("nav.allTabs")}>
          {bottom ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        side={bottom ? "top" : "bottom"}
        className="w-list"
        onCloseAutoFocus={(event) => {
          if (asked.current) event.preventDefault();
        }}
      >
        {tabs.map((tab, index) => (
          <DropdownMenuItem
            key={tab.id}
            onSelect={() => onSetActiveTab(tab.id)}
            className={cn("group", tab.id !== activeTabId && "text-fg-dim")}
            title={tab.type === "dashboard" ? undefined : tab.label}
            {...closeRowProps(
              tab.type === "dashboard" ? undefined : () => void close(tab.id),
            )}
          >
            <TabColorMark hostId={tab.host?.id} />
            {tabIcon(tab.type)}
            {showTabNumbers && tab.type !== "dashboard" && (
              <span className="shrink-0 tabular-nums text-fg-dim">
                {tabNumber(tabs, index)}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">
              {tab.type === "dashboard" ? t("nav.dashboard") : tab.label}
            </span>
            <CarefulMark host={tab.host} />
            {tab.group && (
              <span className="min-w-0 max-w-1/3 truncate text-small text-fg-dim">
                {tab.group}
              </span>
            )}
            {tab.type !== "dashboard" && (
              <RowEndButton
                always
                tabIndex={-1}
                label={t("nav.close")}
                onPointerDown={stopPress}
                onPointerUp={stopPress}
                onClick={(event) => {
                  const row = event.currentTarget.closest("[role=menuitem]");
                  if (row) focusNextRow(row as HTMLElement);
                  void close(tab.id);
                }}
              >
                <XIcon />
              </RowEndButton>
            )}
          </DropdownMenuItem>
        ))}
        {more.length > 0 && <DropdownMenuSeparator />}
        {more.map(({ actionId, titleKey, icon: Icon }) => (
          <DropdownMenuItem
            key={actionId}
            onSelect={() => void invokeAction(actionId)}
          >
            {Icon && <Icon />}
            {t(titleKey)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEndSide } from "@/i18n/direction";
import { IconButton } from "@/components/button";
import { AppsIcon, PinIcon } from "@/components/icons";
import {
  menuButtonClass,
  menuContentClass,
  menuLabelClass,
  menuSearchRowClass,
  menuSeparatorClass,
} from "@/components/menu-styles";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/popover";
import { SearchBox } from "@/components/search-box";
import { cn } from "@/lib/utils";
import { useActionSlot } from "@/hooks/use-action-slot";
import { invokeAction } from "@/registry/action-registry";
import { TABS_MENU_SLOT } from "@/shell/tabs-menu-slot";
import { useShell } from "@/shell/controller/shell-context";
import { togglePinnedPage } from "../layout/use-layout";
import { usePagePins, usePages, type PageDef } from "./pages";
import { BrandMenuButton } from "@/components/brand-logo";

/** Over this many pages the menu gets a search box. */
const SEARCH_FROM = 10;

/** The page rows with their pin buttons, and a search box over 10 pages. */
export function PageMenuList({
  pages,
  pinned,
  locked,
  activeType,
  onOpen,
  onTogglePin,
}: {
  pages: PageDef[];
  pinned: string[];
  locked: boolean;
  activeType?: string;
  onOpen: (id: string) => void;
  onTogglePin: (id: string) => void;
}) {
  const { t } = useTranslation();
  const endSide = useEndSide();
  const [query, setQuery] = useState("");
  const found = query.trim().toLowerCase();
  const shown = found
    ? pages.filter((page) => page.label.toLowerCase().includes(found))
    : pages;
  const row = (page: PageDef) => {
    const Icon = page.icon ?? page.pluginIcon ?? AppsIcon;
    const isPinned = pinned.includes(page.id);
    return (
      <div key={page.id} className="flex items-center gap-1">
        <button
          type="button"
          data-selected={activeType === page.tabType || undefined}
          className={cn(menuButtonClass, "min-w-0 flex-1")}
          onClick={() => onOpen(page.id)}
        >
          <Icon className="size-icon shrink-0" />
          <span className="truncate">{page.label}</span>
        </button>
        {!locked && (
          <IconButton
            label={t(isPinned ? "frame.unpin" : "frame.pin")}
            aria-pressed={isPinned}
            side={endSide}
            className={isPinned ? "text-accent" : "text-fg-dim"}
            onClick={() => onTogglePin(page.id)}
          >
            <PinIcon />
          </IconButton>
        )}
      </div>
    );
  };
  const core = shown.filter((page) => page.group === "core");
  const plugin = shown.filter((page) => page.group === "plugin");
  return (
    <>
      {pages.length > SEARCH_FROM && (
        <div className={cn(menuSearchRowClass, "-mx-1 -mt-1 mb-1")}>
          <SearchBox
            value={query}
            onChange={setQuery}
            placeholder={t("frame.findPage")}
            label={t("frame.findPage")}
            onEnter={() => shown[0] && onOpen(shown[0].id)}
          />
        </div>
      )}
      {core.map(row)}
      {plugin.length > 0 && (
        <>
          {core.length > 0 && <div className={menuSeparatorClass} />}
          <div className={menuLabelClass}>{t("frame.pluginPages")}</div>
          {plugin.map(row)}
        </>
      )}
      {shown.length === 0 && (
        <div className={menuLabelClass}>{t("frame.noPages")}</div>
      )}
    </>
  );
}

/**
 * The logo button. It opens every page the user can reach, each with a pin
 * that keeps it at the top of the sidebar. Settings and New host have their
 * own buttons, so they are not in here.
 */
export function PageMenu({
  onNavigate,
  side = "bottom",
}: {
  onNavigate?: () => void;
  side?: "bottom" | "left" | "right";
}) {
  const { t } = useTranslation();
  const callbacks = useShell((shell) => shell.callbacks);
  const activeType = useShell((shell) => shell.tabs.active?.type);
  const pages = usePages();
  const { pinned, locked } = usePagePins();
  const [open, setOpen] = useState(false);
  const more = useActionSlot(TABS_MENU_SLOT);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <BrandMenuButton
          aria-label={t("frame.pagesMenu")}
          title={t("frame.pagesMenu")}
          aria-haspopup="dialog"
        />
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align="start"
        aria-label={t("frame.pagesMenu")}
        className={cn(
          menuContentClass,
          "w-auto max-h-(--radix-popover-content-available-height) min-w-sidebar",
        )}
      >
        <PageMenuList
          pages={pages}
          pinned={pinned}
          locked={locked}
          activeType={activeType}
          onOpen={(id) => {
            setOpen(false);
            callbacks.openRailView(id);
            onNavigate?.();
          }}
          onTogglePin={(id) => togglePinnedPage(id, pinned)}
        />
        {more.length > 0 && <div className={menuSeparatorClass} />}
        {more.map(({ actionId, titleKey, icon: Icon }) => (
          <button
            key={actionId}
            type="button"
            className={menuButtonClass}
            onClick={() => {
              setOpen(false);
              void invokeAction(actionId);
              onNavigate?.();
            }}
          >
            {Icon && <Icon className="size-icon shrink-0" />}
            <span className="truncate">{t(titleKey)}</span>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

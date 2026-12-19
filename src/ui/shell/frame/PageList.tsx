import { useState } from "react";
import { useTranslation } from "@/app-api";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/context-menu";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/popover";
import { NavRow, RowEndButton, FrameRule } from "@/components/frame-kit";
import {
  AppsIcon,
  PinIcon,
  PinSlashIcon,
  ServerIcon,
  XIcon,
} from "@/components/icons";
import { useShellController } from "@/shell/controller/ShellControllerProvider";
import { setPinnedPages, togglePinnedPage } from "../layout/use-layout";
import { usePagePins, usePages, type PageDef } from "./pages";

export function PageList({
  onlyMenu = false,
  showPinned = true,
  showOpen = true,
  showClose = true,
  onNavigate,
  logo,
}: {
  onlyMenu?: boolean;
  showPinned?: boolean;
  showOpen?: boolean;
  showClose?: boolean;
  onNavigate?: () => void;
  logo?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { callbacks, tabs } = useShellController();
  const pages = usePages();
  const { pinned, locked } = usePagePins();
  const [menu, setMenu] = useState(false);
  const open = (id: string) => {
    setMenu(false);
    callbacks.openRailView(id);
    onNavigate?.();
  };
  const all = (
    <NavRow
      icon={<ServerIcon />}
      label={t("frame.allHosts")}
      selected={tabs.active?.type === "hosts"}
      onClick={() => open("hosts")}
    />
  );
  const row = (page: PageDef, inMenu: boolean) => {
    const Icon = page.icon ?? page.pluginIcon ?? AppsIcon;
    const isPinned = pinned.includes(page.id);
    const label = t(isPinned ? "frame.unpin" : "frame.pin");
    return (
      <ContextMenu key={page.id}>
        <ContextMenuTrigger asChild>
          <NavRow
            draggable={!inMenu && !locked}
            onDragStart={(e) =>
              e.dataTransfer.setData("application/x-termix-page", page.id)
            }
            onDragOver={(e) => {
              if (
                !inMenu &&
                e.dataTransfer.types.includes("application/x-termix-page")
              )
                e.preventDefault();
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData("application/x-termix-page");
              if (!pinned.includes(id) || id === page.id) return;
              const next = pinned.filter((other) => other !== id);
              next.splice(next.indexOf(page.id), 0, id);
              setPinnedPages(next);
            }}
            icon={<Icon />}
            label={page.label}
            selected={tabs.active?.type === page.tabType}
            onClick={() => open(page.id)}
            end={
              inMenu &&
              !locked && (
                <RowEndButton
                  label={label}
                  always
                  onClick={() => togglePinnedPage(page.id, pinned)}
                >
                  {isPinned ? <PinSlashIcon /> : <PinIcon />}
                </RowEndButton>
              )
            }
          />
        </ContextMenuTrigger>
        {!locked && (
          <ContextMenuContent>
            <ContextMenuItem onSelect={() => togglePinnedPage(page.id, pinned)}>
              {label}
            </ContextMenuItem>
          </ContextMenuContent>
        )}
      </ContextMenu>
    );
  };
  return (
    <>
      {!onlyMenu && (
        <>
          {all}
          {showPinned &&
            pinned.map((id) => {
              const page = pages.find((p) => p.id === id);
              return page && row(page, false);
            })}
          {showOpen &&
            tabs.topLevel
              .filter(
                (tab) =>
                  !tab.host &&
                  tab.type !== "hosts" &&
                  !(
                    showPinned &&
                    pages.some(
                      (page) =>
                        page.tabType === tab.type && pinned.includes(page.id),
                    )
                  ),
              )
              .map((tab) => {
                const page = pages.find((p) => p.tabType === tab.type);
                const Icon = page?.icon ?? page?.pluginIcon ?? AppsIcon;
                return (
                  <NavRow
                    key={tab.id}
                    icon={<Icon />}
                    label={tab.customLabel ?? page?.label ?? tab.label}
                    selected={tabs.activeId === tab.id}
                    onClick={() => {
                      tabs.setActive(tab.id);
                      onNavigate?.();
                    }}
                    end={
                      showClose &&
                      tab.id !== "dashboard" && (
                        <RowEndButton
                          label={t("common.close")}
                          onClick={() => void tabs.close(tab.id)}
                        >
                          <XIcon />
                        </RowEndButton>
                      )
                    }
                  />
                );
              })}
        </>
      )}
      <Popover open={menu} onOpenChange={setMenu}>
        <PopoverTrigger asChild>
          {logo ?? <NavRow icon={<AppsIcon />} label={t("frame.morePages")} />}
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={t("frame.morePages")}
          className="max-h-(--radix-popover-content-available-height) overflow-y-auto p-1"
        >
          {onlyMenu && all}
          {pages.filter((p) => p.group === "core").map((p) => row(p, true))}
          {pages.some((p) => p.group === "plugin") && (
            <>
              <FrameRule />
              <span className="px-3 text-small text-fg-dim">
                {t("frame.pluginPages")}
              </span>
            </>
          )}
          {pages.filter((p) => p.group === "plugin").map((p) => row(p, true))}
          {logo && (
            <NavRow
              label={t("nav.settings")}
              onClick={() => open("settings")}
            />
          )}
        </PopoverContent>
      </Popover>
    </>
  );
}

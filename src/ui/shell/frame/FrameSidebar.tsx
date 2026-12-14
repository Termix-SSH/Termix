import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { SearchBox } from "@/components/search-box";
import { useRailItems } from "@/sidebar/rail-items";
import { RailBadge } from "@/features/classic-layout/sidebar/RailBadge";
import { Pane } from "@/components/pane";
import {
  ArrowLeftIcon,
  BellIcon,
  GearIcon,
  PersonIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
} from "@/components/icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/dropdown-menu";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/context-menu";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { useBranding } from "@/contexts/BrandingContext";
import { HostsPanel } from "@/features/classic-layout/sidebar/HostsPanel";
import { useHostPolicy } from "@/features/classic-layout/sidebar/use-host-policy";
import { getBasePath } from "@/lib/base-path";
import { rem } from "@/lib/rem";
import { ComponentSlot } from "../ActionSlot";
import { useShellController } from "../controller/ShellControllerProvider";
import type { LayoutSettings } from "../layout/layout-settings";
import { usePagePins, usePages } from "./pages";
import { PageList } from "./PageList";
import { FindList, useFindKeys } from "./FindList";
import { useFindSections } from "./find";
import { HostRowFrameContext } from "./host-row-frame";
import { frontTab } from "./open-page";

function Footer({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation();
  const {
    tabs,
    callbacks,
    username,
    logout,
    isMobile,
    isElectron,
    regions: { left },
  } = useShellController();
  const alerts = useRailItems().find(
    (item) => item.id === "alerts" && !item.hidden,
  );
  return (
    <div
      className={
        compact ? "flex flex-col items-center" : "flex items-center gap-1 px-1"
      }
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="flex h-touch min-w-0 flex-1 items-center gap-2 px-2"
            aria-label={username}
          >
            <PersonIcon />
            {!compact && !isMobile && (
              <span className="truncate">{username}</span>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem
            onSelect={() =>
              tabs.openSingleton("settings", undefined, undefined, {
                section: "account",
                revealAt: Date.now(),
              })
            }
          >
            {t("settings.account")}
          </DropdownMenuItem>
          <ComponentSlot slotId="shell.accountSwitcher" />
          {!isElectron && (
            <DropdownMenuItem onSelect={() => logout({ manual: true })}>
              {t("common.logout")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {alerts && (
        <span className="relative">
          <IconButton
            label={t("nav.alerts")}
            onClick={() => callbacks.openRailView("alerts")}
          >
            <BellIcon />
          </IconButton>
          {alerts.useBadge && (
            <RailBadge useBadge={alerts.useBadge} className="top-0 right-0" />
          )}
        </span>
      )}
      {!isMobile && (
        <>
          <IconButton
            label={t("nav.settings")}
            onClick={() => tabs.openSingleton("settings")}
          >
            <GearIcon />
          </IconButton>
          <IconButton
            label={t(left.open ? "frame.hideSidebar" : "frame.showSidebar")}
            onClick={() => left.setOpen(!left.open)}
          >
            {left.open ? <SidebarCollapseIcon /> : <SidebarExpandIcon />}
          </IconButton>
        </>
      )}
    </div>
  );
}

function Logo() {
  const { appName, logo } = useBranding();
  return (
    <img
      alt={appName}
      src={logo || getBasePath() + "/icon.svg"}
      className="size-control"
    />
  );
}

export function PhoneHeader({
  tree,
  back,
  navigate,
}: {
  tree: boolean;
  back: () => void;
  navigate: () => void;
}) {
  const { palette } = useShellController();
  const { t } = useTranslation();
  return (
    <Pane
      area="frame"
      as="header"
      className="flex h-touch items-center gap-1 px-2"
    >
      <PageList
        onlyMenu
        onNavigate={navigate}
        logo={
          <button aria-label={t("frame.morePages")}>
            <Logo />
          </button>
        }
      />
      {!tree && (
        <IconButton label={t("common.back")} onClick={back}>
          <ArrowLeftIcon />
        </IconButton>
      )}
      <div className="flex-1" />
      <IconButton label={t("frame.findAnything")} onClick={palette.open}>
        <SearchIcon />
      </IconButton>
      <Footer />
    </Pane>
  );
}

export function FrameSidebar({
  layout,
  onNavigate,
}: {
  layout: LayoutSettings;
  onNavigate: () => void;
}) {
  const { t } = useTranslation();
  const {
    hosts,
    tabs,
    callbacks,
    regions: { left },
    isMobile,
    palette,
  } = useShellController();
  const pages = usePages();
  const { pinned } = usePagePins();
  const policy = useHostPolicy();
  const [folder, setFolder] = useState<string>();
  const [query, setQuery] = useState("");
  const sections = useFindSections(query, { hosts: false });
  const keys = useFindKeys(
    sections,
    () => {
      setQuery("");
      onNavigate();
    },
    query,
  );
  const last = useRef(new Map<string, string>());
  const active = frontTab(tabs.list, tabs.activeId);
  useEffect(() => {
    if (active?.host) last.current.set(active.host.id, active.id);
  }, [active]);
  const openByHost = useMemo(() => {
    const groups = new Map<string, typeof tabs.list>();
    for (const tab of tabs.list)
      if (tab.host) {
        const group = groups.get(tab.host.id);
        if (group) group.push(tab);
        else groups.set(tab.host.id, [tab]);
      }
    return groups;
  }, [tabs.list]);
  const frame = {
    searchHostId:
      query && keys.items[keys.index]?.id.startsWith("host-")
        ? keys.items[keys.index].id.slice(5)
        : undefined,
    activate: (hostId: string) => {
      const group = openByHost.get(hostId);
      const tab =
        group?.find((tab) => tab.id === last.current.get(hostId)) ?? group?.[0];
      if (!tab) return false;
      tabs.setActive(tab.id);
      onNavigate();
      return true;
    },
    close: async (hostId: string) => {
      for (const tab of openByHost.get(hostId) ?? []) await tabs.close(tab.id);
    },
    openCount: (hostId: string) => openByHost.get(hostId)?.length ?? 0,
    showClose: !layout.tabBar,
    openInTree: layout.openInTree,
    osLogos: layout.osLogos,
    pluginBadges: layout.pluginBadges,
  };
  const right = !isMobile && layout.sidebarSide === "right";
  if (!isMobile && !left.open)
    return (
      <Pane
        as="aside"
        area="frame"
        edge={right ? "left" : "none"}
        className="flex w-touch shrink-0 flex-col items-center gap-1 overflow-y-auto py-2"
      >
        <Logo />
        <IconButton label={t("frame.findAnything")} onClick={palette.open}>
          <SearchIcon />
        </IconButton>
        <IconButton
          label={t("frame.allHosts")}
          onClick={() => callbacks.openRailView("hosts")}
        >
          <ServerIcon />
        </IconButton>
        {layout.pinnedPages &&
          pinned.map((id) => {
            const page = pages.find((p) => p.id === id);
            if (!page) return null;
            const Icon = page.icon ?? page.pluginIcon ?? ServerIcon;
            return (
              <IconButton
                key={id}
                label={page.label}
                onClick={() => callbacks.openRailView(id)}
              >
                <Icon />
              </IconButton>
            );
          })}
        {[...openByHost].map(([id, group]) => (
          <IconButton
            key={id}
            label={group[0].host!.name}
            onClick={() => frame.activate(id)}
          >
            <ServerIcon />
          </IconButton>
        ))}
        <div className="mt-auto">
          <Footer compact />
        </div>
      </Pane>
    );
  return (
    <Pane
      as="aside"
      area="frame"
      edge={right ? "left" : isMobile ? "top" : "none"}
      className="relative flex shrink-0 flex-col overflow-hidden"
      style={isMobile ? { flex: 1 } : { width: rem(left.width) }}
    >
      {!isMobile && !right && <div data-mac-sidebar="" className="hidden" />}
      <div className="flex h-tool-row shrink-0 items-center gap-2 px-2">
        {!isMobile && <Logo />}
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t("frame.findAnything")}
          label={t("frame.findAnything")}
          onKeyDown={keys.onKeyDown}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton label={t("frame.addHost")}>
              <PlusIcon />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {policy.manualCreate && (
              <DropdownMenuItem
                onSelect={() => {
                  callbacks.openHostEditor?.();
                  onNavigate();
                }}
              >
                {t("frame.addHost")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={() =>
                window.dispatchEvent(new Event("hosts:create-folder"))
              }
            >
              {t("hosts.newFolder")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {!query && !isMobile && (
        <div className="max-h-dialog overflow-y-auto">
          <PageList
            onlyMenu={layout.pageList === "button"}
            showOpen={layout.openInTree}
            showPinned={layout.pinnedPages}
            showClose={!layout.tabBar}
          />
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="flex min-h-0 flex-1 flex-col"
            onContextMenu={(e) =>
              setFolder(
                (e.target as Element).closest<HTMLElement>("[data-folder-path]")
                  ?.dataset.folderPath,
              )
            }
          >
            <HostRowFrameContext.Provider value={frame}>
              <SurfaceScope
                kind="panel"
                className="min-h-0 flex-1 overflow-hidden"
              >
                <HostsPanel
                  query={query}
                  onOpenTab={(host, type, options) => {
                    tabs.connectHost(host, type, options);
                    onNavigate();
                  }}
                  onEditHost={(host) => {
                    hosts.edit(host);
                    onNavigate();
                  }}
                  hostTree={hosts.tree ?? undefined}
                  loading={hosts.loading}
                  active
                />
              </SurfaceScope>
            </HostRowFrameContext.Provider>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          {policy.manualCreate && (
            <ContextMenuItem
              onSelect={() => {
                callbacks.openHostEditor?.({ folder });
                onNavigate();
              }}
            >
              {t("frame.addHost")}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            onSelect={() =>
              window.dispatchEvent(
                new CustomEvent("hosts:create-folder", { detail: folder }),
              )
            }
          >
            {t("hosts.newFolder")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {query && (
        <FindList
          className="max-h-dialog overflow-y-auto"
          sections={sections.filter((section) => section.id !== "hosts")}
          activeIndex={
            keys.index -
            (sections.find((section) => section.id === "hosts")?.items.length ??
              0)
          }
          onRun={keys.run}
          onHover={(i) =>
            keys.setIndex(
              i +
                (sections.find((section) => section.id === "hosts")?.items
                  .length ?? 0),
            )
          }
        />
      )}
      {!isMobile && (
        <>
          <Pane area="frame" edge="top">
            <Footer />
          </Pane>
          <div
            role="separator"
            aria-label={t("frame.resizeSidebar")}
            aria-orientation="vertical"
            onMouseDown={left.startResize}
            onDoubleClick={left.resetWidth}
            className={
              "absolute inset-y-0 w-1 cursor-col-resize " +
              (right ? "left-0" : "right-0")
            }
          />
        </>
      )}
    </Pane>
  );
}

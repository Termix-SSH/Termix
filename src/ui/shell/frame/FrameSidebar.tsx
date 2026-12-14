import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { IconButton } from "@/components/button";
import { SearchBox } from "@/components/search-box";
import { Pane } from "@/components/pane";
import { PlusIcon, SearchIcon, ServerIcon } from "@/components/icons";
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
import { HostsPanel } from "@/features/classic-layout/sidebar/HostsPanel";
import { useHostPolicy } from "@/features/classic-layout/sidebar/use-host-policy";
import { rem } from "@/lib/rem";
import { useShellController } from "../controller/ShellControllerProvider";
import type { LayoutSettings } from "../layout/layout-settings";
import { usePagePins, usePages } from "./pages";
import { PageList } from "./PageList";
import { FindList, useFindKeys } from "./FindList";
import { useFindSections } from "./find";
import { HostRowFrameContext } from "./host-row-frame";
import { frontTab } from "./open-page";
import { Footer, Logo } from "./SidebarFooter";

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
  // The tree is the tab list, so the host in front is never left folded away.
  const frontHostId = active?.host?.id;
  useEffect(() => {
    if (frontHostId)
      window.dispatchEvent(
        new CustomEvent("hosts:reveal", { detail: String(frontHostId) }),
      );
  }, [frontHostId]);
  const tabList = tabs.list;
  const openByHost = useMemo(() => {
    const groups = new Map<string, typeof tabList>();
    for (const tab of tabList)
      if (tab.host) {
        const group = groups.get(tab.host.id);
        if (group) group.push(tab);
        else groups.set(tab.host.id, [tab]);
      }
    return groups;
  }, [tabList]);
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
    menuButton: layout.hostMenuButton,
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
      <div className="flex h-tool-row shrink-0 items-center gap-2 px-2 pointer-coarse:h-auto pointer-coarse:min-h-tool-row pointer-coarse:py-2">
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
        <div className="max-h-2/5 shrink-0 overflow-y-auto">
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

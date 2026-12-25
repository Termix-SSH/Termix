import { inlineSign, useEndSide } from "@/i18n/direction";
import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "@/app-api";
import { AddButton, IconButton } from "@/components/button";
import { SearchBox } from "@/components/search-box";
import { Pane } from "@/components/pane";
import { SearchIcon, ServerIcon } from "@/components/icons";
import { SplitHandle } from "@/components/split-handle";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/context-menu";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { HostsPanel } from "@/sidebar/HostsPanel";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { kit } from "@/components/kit-looks";
import { rem, remScale } from "@/lib/rem";
import { useShellController } from "@/shell/controller/shell-context";
import {
  clampWidth,
  DOCK_MAX_WIDTH,
  DOCK_MIN_WIDTH,
} from "../controller/use-regions";
import type { LayoutSettings } from "../layout/layout-settings";
import { setLayout } from "../layout/use-layout";
import { usePagePins, usePages } from "./pages";
import { PageMenu } from "./PageMenu";
import { PinnedPages } from "./PinnedPages";
import {
  clampPinnedHeight,
  pinnedContentHeight,
} from "@/shell/frame/pinned-pages-math";
import { FindList } from "./FindList";
import { useFindKeys } from "@/shell/frame/use-find-keys";
import { useFindSections } from "./find";
import { HostRowFrameContext } from "./host-row-frame";
import { hasTabCloseGuard } from "../tab-close-guards";
import { frontTab } from "./open-page";
import { Footer } from "./SidebarFooter";
import { OpenSessions } from "./OpenSessions";
import { useOpenSessions } from "@/shell/frame/use-open-sessions";
import { SIDEBAR_ID } from "./SkipLinks";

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
  const aside = useRef<HTMLElement>(null);
  const pinBox = useRef<HTMLDivElement>(null);
  // While dragging, the height lives here; it is saved once on release.
  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const pinnedHeight = dragHeight ?? layout.pinnedHeight;
  const pendingHeight = useRef<number | null>(null);
  const resizePinned = (delta: number) => {
    const box = pinBox.current;
    if (!box) return;
    const scale = remScale();
    // The host tree keeps room for its toolbar and a few rows.
    const room = (aside.current?.clientHeight ?? 0) - 160 * scale;
    const next = clampPinnedHeight(
      box.getBoundingClientRect().height + delta,
      pinnedContentHeight(box),
      room,
    );
    pendingHeight.current = next / scale;
    setDragHeight(pendingHeight.current);
  };
  const savePinnedHeight = () => {
    if (pendingHeight.current !== null)
      setLayout({ pinnedHeight: pendingHeight.current });
    pendingHeight.current = null;
    setDragHeight(null);
  };
  const [folder, setFolder] = useState<string>();
  const [query, setQuery] = useState("");
  // The box updates at once; the 500 row tree filters after.
  const found = useDeferredValue(query);
  const sections = useFindSections(found, { hosts: false });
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
  const searchHostId =
    query && keys.items[keys.index]?.id.startsWith("host-")
      ? keys.items[keys.index].id.slice(5)
      : undefined;
  // Rows read the frame through context; a new object would redraw them all.
  const latest = useRef({ tabs, onNavigate });
  useLayoutEffect(() => {
    latest.current = { tabs, onNavigate };
  });
  const frame = useMemo(
    () => ({
      searchHostId,
      frontHostId,
      activate: (hostId: string) => {
        const group = openByHost.get(hostId);
        const tab =
          group?.find((tab) => tab.id === last.current.get(hostId)) ??
          group?.[0];
        if (!tab) return false;
        latest.current.tabs.setActive(tab.id);
        latest.current.onNavigate();
        return true;
      },
      close: async (hostId: string) => {
        for (const tab of openByHost.get(hostId) ?? []) {
          if (hasTabCloseGuard(tab.id)) latest.current.onNavigate();
          await latest.current.tabs.close(tab.id);
        }
      },
      openCount: (hostId: string) => openByHost.get(hostId)?.length ?? 0,
      showClose: layout.tabBar === "off",
      openInTree: layout.openInTree,
      osLogos: layout.osLogos,
      pluginBadges: layout.pluginBadges,
      menuButton: layout.hostMenuButton,
    }),
    [
      searchHostId,
      frontHostId,
      openByHost,
      layout.tabBar,
      layout.openInTree,
      layout.osLogos,
      layout.pluginBadges,
      layout.hostMenuButton,
    ],
  );
  const right = !isMobile && layout.sidebarSide === "right";
  const endSide = useEndSide();
  const sessions = useOpenSessions(layout.tabBar === "off");
  if (!isMobile && !left.open)
    return (
      <Pane
        as="aside"
        id={SIDEBAR_ID}
        tabIndex={-1}
        area="frame"
        aria-label={t("common.sidebar")}
        edge={right ? "start" : "none"}
        className="flex w-touch shrink-0 flex-col items-center gap-1 overflow-y-auto py-2"
      >
        <PageMenu side={endSide} />
        <IconButton label={t("frame.findAnything")} onClick={palette.open}>
          <SearchIcon />
        </IconButton>
        {pinned.map((id) => {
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
        <OpenSessions sessions={sessions} compact />
        <div className="mt-auto">
          <Footer compact />
        </div>
      </Pane>
    );
  return (
    <Pane
      ref={aside}
      as="aside"
      id={SIDEBAR_ID}
      tabIndex={-1}
      area="frame"
      aria-label={t("common.sidebar")}
      edge={right ? "start" : isMobile ? "top" : "none"}
      className="relative flex shrink-0 flex-col overflow-hidden"
      style={isMobile ? { flex: 1 } : { width: rem(left.width) }}
    >
      {!isMobile && !right && <div data-mac-sidebar="" className="hidden" />}
      <div className="flex h-tool-row shrink-0 items-center gap-2 px-2 pointer-coarse:h-auto pointer-coarse:min-h-tool-row pointer-coarse:py-2">
        {!isMobile && <PageMenu />}
        <SearchBox
          value={query}
          onChange={setQuery}
          placeholder={t("frame.findAnything")}
          label={t("frame.findAnything")}
          onKeyDown={keys.onKeyDown}
          inputProps={query ? keys.inputProps : undefined}
        />
        {policy.manualCreate && (
          <AddButton
            compact
            label={t("frame.addHost")}
            onClick={() => {
              callbacks.openHostEditor?.();
              onNavigate();
            }}
          />
        )}
      </div>
      {!query && pinned.length > 0 && (
        <Pane
          ref={pinBox}
          area="frame"
          edge="top"
          data-testid="pinned-pages"
          className={
            "shrink-0 overflow-y-auto" +
            (pinnedHeight > 0 && !isMobile ? "" : " max-h-2/5")
          }
          style={
            pinnedHeight > 0 && !isMobile
              ? { maxHeight: rem(pinnedHeight) }
              : undefined
          }
        >
          <PinnedPages onNavigate={onNavigate} />
        </Pane>
      )}
      {!query && !isMobile && pinned.length > 0 && (
        <div className="relative shrink-0">
          <SplitHandle
            orientation="horizontal"
            label={t("frame.resizePinned")}
            onResize={resizePinned}
            onResizeEnd={savePinnedHeight}
          />
        </div>
      )}
      {!query && <OpenSessions sessions={sessions} onNavigate={onNavigate} />}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className="relative flex min-h-0 flex-1 flex-col"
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
                  query={found}
                  onOpenTab={(host, type, options) => {
                    tabs.connectHost(host, type, options);
                    onNavigate();
                  }}
                  onCloseSidebar={() => {
                    if (!isMobile) left.setOpen(false);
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
          // Leaves room for the hosts found in the tree, also on a short screen.
          className="max-h-1/2 shrink-0 overflow-y-auto"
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
            aria-valuenow={left.width}
            aria-valuemin={DOCK_MIN_WIDTH}
            aria-valuemax={DOCK_MAX_WIDTH}
            tabIndex={0}
            onKeyDown={(event) => {
              const step = { ArrowLeft: -10, ArrowRight: 10 }[event.key];
              if (!step) return;
              event.preventDefault();
              // `right` is the end side, which is the left edge in RTL.
              const grow = (right ? -step : step) * inlineSign();
              left.setWidth(clampWidth(left.width + grow));
            }}
            onMouseDown={left.startResize}
            onDoubleClick={left.resetWidth}
            className={
              `absolute inset-y-0 w-1 cursor-col-resize ${kit.focusFillOn} ` +
              (right ? "inset-s-0" : "inset-e-0")
            }
          />
        </>
      )}
    </Pane>
  );
}

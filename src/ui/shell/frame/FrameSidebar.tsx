import { useDeferredValue, useRef, useState } from "react";
import { useTranslation } from "@/app-api";
import { AddButton } from "@/components/button";
import { SearchBox } from "@/components/search-box";
import { Pane } from "@/components/pane";
import { useHostPolicy } from "@/hosts/use-host-policy";
import { rem } from "@/lib/rem";
import { useShell } from "@/shell/controller/shell-context";
import type { LayoutSettings } from "@/types/layout-settings";
import { usePagePins } from "./pages";
import { PageMenu } from "./PageMenu";
import { FindList } from "./FindList";
import { useFindKeys } from "@/shell/frame/use-find-keys";
import { useFindSections } from "./find";
import type { FindSection } from "./find-types";
import { Footer } from "./SidebarFooter";
import { SIDEBAR_ID } from "./SkipLinks";
import { CompactSidebar } from "./CompactSidebar";
import { HostRowFrameProvider } from "./HostRowFrameProvider";
import { PinnedBox } from "./PinnedBox";
import { SidebarHosts } from "./SidebarHosts";
import { SidebarResizer } from "./SidebarResizer";
import { SidebarSessions } from "./SidebarSessions";

/** The results under the tree, which already shows the hosts found. */
function SidebarResults({
  sections,
  keys,
}: {
  sections: FindSection[];
  keys: ReturnType<typeof useFindKeys>;
}) {
  const hosts =
    sections.find((section) => section.id === "hosts")?.items.length ?? 0;
  return (
    <FindList
      // Leaves room for the hosts found in the tree, also on a short screen.
      className="max-h-1/2 shrink-0 overflow-y-auto"
      sections={sections.filter((section) => section.id !== "hosts")}
      activeIndex={keys.index - hosts}
      onRun={keys.run}
      onHover={(i) => keys.setIndex(i + hosts)}
    />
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
  const isMobile = useShell((shell) => shell.isMobile);
  const left = useShell((shell) => shell.regions.left);
  const openHostEditor = useShell((shell) => shell.callbacks.openHostEditor);
  const { pinned } = usePagePins();
  const policy = useHostPolicy();
  const aside = useRef<HTMLElement>(null);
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
  const searchHostId =
    query && keys.items[keys.index]?.id.startsWith("host-")
      ? keys.items[keys.index].id.slice(5)
      : undefined;
  const right = !isMobile && layout.sidebarSide === "right";
  const sessions = layout.tabBar === "off";
  return (
    <HostRowFrameProvider
      layout={layout}
      searchHostId={searchHostId}
      onNavigate={onNavigate}
    >
      {!isMobile && !left.open ? (
        <CompactSidebar right={right} sessions={sessions} />
      ) : (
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
          {!isMobile && !right && (
            <div data-mac-sidebar="" className="hidden" />
          )}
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
                  openHostEditor?.();
                  onNavigate();
                }}
              />
            )}
          </div>
          {!query && pinned.length > 0 && (
            <PinnedBox
              sidebar={aside}
              height={layout.pinnedHeight}
              isMobile={isMobile}
              onNavigate={onNavigate}
            />
          )}
          {!query && (
            <SidebarSessions enabled={sessions} onNavigate={onNavigate} />
          )}
          <SidebarHosts query={found} onNavigate={onNavigate} />
          {query && <SidebarResults sections={sections} keys={keys} />}
          {!isMobile && (
            <>
              <Pane area="frame" edge="top">
                <Footer />
              </Pane>
              <SidebarResizer right={right} />
            </>
          )}
        </Pane>
      )}
    </HostRowFrameProvider>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { SurfaceScope, LendSurface } from "@/components/surface/surface-scope";
import { InterfaceDefaultsSync } from "@/shell/InterfaceDefaultsSync";
import { TabBar } from "@/shell/tab-bar/TabBar";
import { ComponentSlot } from "../ActionSlot";
import { ShellConfirmCapture } from "../controller/ShellControllerProvider";
import { useShell } from "@/shell/controller/shell-context";
import { TabStage } from "../stage/TabStage";
import { useLayout } from "../layout/use-layout";
import { defaultLayout } from "@/types/layout-settings";
import { JobsStatus } from "@/shell/frame/JobsButton";
import { BottomBar } from "./BottomBar";
import { FindOverlay } from "./FindOverlay";
import { FrameSidebar } from "./FrameSidebar";
import { PhoneHeader } from "./SidebarFooter";
import { SkipLinks } from "./SkipLinks";
import { HostTools } from "./HostTools";
import { frontTab } from "./open-page";
import { useClosePagesLeftBehind } from "./tab-places";
import { loadLaterEnglish } from "@/i18n/i18n";
import { warmLazyParts } from "@/lib/lazy-part";
import { useBarJobs } from "@/jobs/use-bar-jobs";

/** The tab bar, which redraws on its own when tabs change. */
function FrameTabBar({ bottom }: { bottom: boolean }) {
  const shell = useShell((shell) => ({
    tabs: shell.tabs.topLevel,
    activeId: shell.tabs.activeId,
    setActive: shell.tabs.setActive,
    close: shell.tabs.close,
    refresh: shell.tabs.refresh,
    reorder: shell.tabs.reorder,
    rename: shell.tabs.rename,
    showNumbers: shell.tabs.showNumbers,
    targetTerminal: shell.tabs.targetTerminal,
    activeFull: shell.split.activeFull,
    splitAction: shell.split.handleAction,
    fullscreen: shell.fullscreen.active,
    toggleFullscreen: shell.fullscreen.toggle,
  }));
  return (
    <TabBar
      bottom={bottom}
      tabs={shell.tabs}
      activeTabId={shell.activeId}
      activeSplitFull={shell.activeFull}
      onSetActiveTab={shell.setActive}
      onCloseTab={shell.close}
      onRefreshTab={shell.refresh}
      onReorderTabs={shell.reorder}
      onSplitAction={shell.splitAction}
      onRenameTab={shell.rename}
      isAppFullscreen={shell.fullscreen}
      onToggleAppFullscreen={shell.toggleFullscreen}
      showTabNumbers={shell.showNumbers}
      targetTab={shell.targetTerminal}
    />
  );
}

/** On a phone, opening another tab leaves the host list for it. */
function LeaveTreeOnSwitch({ leave }: { leave: () => void }) {
  const activeId = useShell((shell) => shell.tabs.activeId);
  const previous = useRef(activeId);
  useEffect(() => {
    if (previous.current !== activeId) leave();
    previous.current = activeId;
  }, [activeId, leave]);
  return null;
}

/** Without a tab bar, a page closes once you leave it. */
function PageCloser({ enabled }: { enabled: boolean }) {
  const tabs = useShell((shell) => ({
    list: shell.tabs.list,
    activeId: shell.tabs.activeId,
    ready: shell.tabs.ready,
    close: shell.tabs.close,
  }));
  useClosePagesLeftBehind(enabled, tabs);
  return null;
}

export function AppFrame() {
  const isMobile = useShell((shell) => shell.isMobile);
  const inSplit = useShell((shell) => !!shell.split.active);
  const hasHost = useShell(
    (shell) => !!frontTab(shell.tabs.list, shell.tabs.activeId)?.host,
  );
  const saved = useLayout();
  const layout = isMobile ? defaultLayout() : saved;
  const [phoneTree, setPhoneTree] = useState(true);
  const showPage = useCallback(() => setPhoneTree(false), []);
  const showTree = useCallback(() => setPhoneTree(true), []);
  // Once the frame shows, screens not open yet load in idle time.
  useEffect(() => {
    warmLazyParts([loadLaterEnglish]);
  }, []);
  const { busy } = useBarJobs(isMobile);
  const bottomBar =
    layout.bottomBar === "always" || (layout.bottomBar === "busy" && busy);
  const right = layout.sidebarSide === "right";
  const side = layout.toolRow === "left";
  const hasTool = !inSplit && hasHost;
  const tree = isMobile && phoneTree;
  const tabBar = <FrameTabBar bottom={layout.tabBar === "bottom"} />;
  return (
    <Pane className="flex h-dvh w-screen flex-col overflow-hidden">
      {!tree && <SkipLinks sidebar={!isMobile} />}
      <InterfaceDefaultsSync />
      <LeaveTreeOnSwitch leave={showPage} />
      <PageCloser enabled={layout.tabBar === "off"} />
      {isMobile && (
        <PhoneHeader tree={tree} back={showTree} navigate={showPage} />
      )}
      <div
        className={
          "isolate flex min-h-0 flex-1 " + (right ? "flex-row-reverse" : "")
        }
      >
        {(!isMobile || tree) && (
          <FrameSidebar layout={layout} onNavigate={showPage} />
        )}
        <Pane
          as="main"
          edge={isMobile ? "top" : right ? "none" : "start"}
          className={
            tree
              ? "hidden"
              : "isolate flex min-w-0 flex-1 flex-col overflow-hidden"
          }
        >
          <SurfaceScope kind="tab" className="overflow-hidden">
            <ShellConfirmCapture />
            {/* A phone showing the list has no main area to lend. */}
            {!tree && <LendSurface />}
            {layout.tabBar === "top" && tabBar}
            <div
              className={
                "flex min-h-0 flex-1 " + (side ? "flex-row" : "flex-col")
              }
            >
              {!inSplit && <HostTools side={side} />}
              <Pane
                edge={hasTool ? (side ? "start" : "top") : "none"}
                className="flex min-w-0 flex-1 flex-col"
              >
                <TabStage />
              </Pane>
            </div>
            {layout.tabBar === "bottom" && tabBar}
          </SurfaceScope>
        </Pane>
        <ComponentSlot slotId="shell.rightEdge" />
      </div>
      <JobsStatus />
      {bottomBar && <BottomBar phone={isMobile} />}
      <FindOverlay />
    </Pane>
  );
}

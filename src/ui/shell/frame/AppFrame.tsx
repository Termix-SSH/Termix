import { useEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { InterfaceDefaultsSync } from "@/shell/InterfaceDefaultsSync";
import { TabBar } from "@/shell/tab-bar/TabBar";
import { ComponentSlot } from "../ActionSlot";
import { ShellConfirmCapture } from "../controller/ShellControllerProvider";
import { useShellController } from "@/shell/controller/shell-context";
import { TabStage } from "../stage/TabStage";
import { useLayout } from "../layout/use-layout";
import { defaultLayout } from "../layout/layout-settings";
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

export function AppFrame() {
  const shell = useShellController();
  const { tabs, isMobile } = shell;
  const saved = useLayout();
  const layout = isMobile ? defaultLayout() : saved;
  const [phoneTree, setPhoneTree] = useState(true);
  const previous = useRef(tabs.activeId);
  // Once the frame shows, screens not open yet load in idle time.
  useEffect(() => {
    warmLazyParts([loadLaterEnglish]);
  }, []);
  useEffect(() => {
    if (previous.current !== tabs.activeId) setPhoneTree(false);
    previous.current = tabs.activeId;
  }, [tabs.activeId]);
  useClosePagesLeftBehind(layout.tabBar === "off", tabs);
  const { busy } = useBarJobs(isMobile);
  const bottomBar =
    layout.bottomBar === "always" || (layout.bottomBar === "busy" && busy);
  const right = layout.sidebarSide === "right";
  const side = layout.toolRow === "left";
  const inSplit = !!shell.split.active;
  const hasTool = !inSplit && !!frontTab(tabs.list, tabs.activeId)?.host;
  const tree = isMobile && phoneTree;
  const tabBar = (
    <TabBar
      bottom={layout.tabBar === "bottom"}
      tabs={tabs.topLevel}
      activeTabId={tabs.activeId}
      activeSplitFull={shell.split.activeFull}
      onSetActiveTab={tabs.setActive}
      onCloseTab={tabs.close}
      onRefreshTab={tabs.refresh}
      onReorderTabs={tabs.reorder}
      onSplitAction={shell.split.handleAction}
      onRenameTab={tabs.rename}
      isAppFullscreen={shell.fullscreen.active}
      onToggleAppFullscreen={shell.fullscreen.toggle}
      showTabNumbers={tabs.showNumbers}
      targetTab={tabs.targetTerminal}
    />
  );
  return (
    <Pane className="flex h-dvh w-screen flex-col overflow-hidden">
      {!tree && <SkipLinks sidebar={!isMobile} />}
      <InterfaceDefaultsSync />
      {isMobile && (
        <PhoneHeader
          tree={tree}
          back={() => setPhoneTree(true)}
          navigate={() => setPhoneTree(false)}
        />
      )}
      <div
        className={
          "isolate flex min-h-0 flex-1 " + (right ? "flex-row-reverse" : "")
        }
      >
        {(!isMobile || tree) && (
          <FrameSidebar
            layout={layout}
            onNavigate={() => setPhoneTree(false)}
          />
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

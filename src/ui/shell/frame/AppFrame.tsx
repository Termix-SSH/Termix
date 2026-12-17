import { useEffect, useRef, useState } from "react";
import { Pane } from "@/components/pane";
import { SurfaceScope } from "@/components/surface/surface-scope";
import { InterfaceDefaultsSync } from "@/features/classic-layout/InterfaceDefaultsSync";
import { TabBar } from "@/features/classic-layout/shell/TabBar";
import { ComponentSlot } from "../ActionSlot";
import {
  ShellConfirmCapture,
  useShellController,
} from "../controller/ShellControllerProvider";
import { TabStage } from "../stage/TabStage";
import { useLayout } from "../layout/use-layout";
import { defaultLayout } from "../layout/layout-settings";
import { BottomBar } from "./BottomBar";
import { FindOverlay } from "./FindOverlay";
import { FrameSidebar } from "./FrameSidebar";
import { PhoneHeader } from "./SidebarFooter";
import { HostTools } from "./HostTools";
import { frontTab } from "./open-page";
import { warmLazyParts } from "@/lib/lazy-part";

export function AppFrame() {
  const shell = useShellController();
  const { tabs, hosts, isMobile } = shell;
  const saved = useLayout();
  const layout = isMobile ? defaultLayout() : saved;
  const [phoneTree, setPhoneTree] = useState(true);
  const previous = useRef(tabs.activeId);
  // Once the frame shows, screens not open yet load in idle time.
  useEffect(() => {
    warmLazyParts();
  }, []);
  useEffect(() => {
    if (previous.current !== tabs.activeId) setPhoneTree(false);
    previous.current = tabs.activeId;
  }, [tabs.activeId]);
  const right = layout.sidebarSide === "right";
  const side = layout.toolRow === "left";
  const hasTool = !!frontTab(tabs.list, tabs.activeId)?.host;
  const tree = isMobile && phoneTree;
  return (
    <Pane className="flex h-dvh w-screen flex-col overflow-hidden">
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
          edge={isMobile ? "top" : right ? "none" : "left"}
          className={
            tree
              ? "hidden"
              : "isolate flex min-w-0 flex-1 flex-col overflow-hidden"
          }
        >
          <SurfaceScope kind="tab" className="overflow-hidden">
            <ShellConfirmCapture />
            {layout.tabBar && (
              <TabBar
                tabs={tabs.topLevel}
                activeTabId={tabs.activeId}
                splits={shell.split.summaries}
                activeSplitFull={shell.split.activeFull}
                onSetActiveTab={tabs.setActive}
                onCloseTab={tabs.close}
                onRefreshTab={tabs.refresh}
                onReconnectDisconnected={tabs.reconnectAll}
                onReorderTabs={tabs.reorder}
                onSplitAction={shell.split.handleAction}
                onRenameTab={tabs.rename}
                hosts={hosts.list}
                onEditHost={hosts.edit}
                isAppFullscreen={shell.fullscreen.active}
                onToggleAppFullscreen={shell.fullscreen.toggle}
                showTabNumbers={tabs.showNumbers}
                targetTab={tabs.targetTerminal}
              />
            )}
            <div
              className={
                "flex min-h-0 flex-1 " + (side ? "flex-row" : "flex-col")
              }
            >
              <HostTools side={side} />
              <Pane
                edge={hasTool ? (side ? "left" : "top") : "none"}
                className="flex min-w-0 flex-1 flex-col"
              >
                <TabStage />
              </Pane>
            </div>
          </SurfaceScope>
        </Pane>
        <ComponentSlot slotId="shell.rightEdge" />
      </div>
      {layout.bottomBar && <BottomBar phone={isMobile} />}
      <FindOverlay />
    </Pane>
  );
}

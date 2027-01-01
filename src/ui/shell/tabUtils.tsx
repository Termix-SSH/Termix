import {
  AppsIcon,
  GearIcon,
  PlugIcon,
  ServerIcon,
  SplitViewIcon,
} from "@/components/icons";
import { lazy, memo, Suspense, type ComponentType } from "react";
import { useTranslation } from "react-i18next";
import type { Tab, TabType } from "@/types/ui-types";
import { trackTabHandle } from "@/shell/tab-handles";
import { hostToSSHHost } from "@/lib/host-to-ssh-host";
import { PluginViewPlaceholder } from "@/plugin-host/PluginViewPlaceholder";
import { LoadingState } from "@/components/loading-state";
import {
  getTabType,
  useTabTypes,
  type TabShellCallbacks,
  type TabTypeDef,
} from "@/registry/tab-registry";
import {
  listRegisteredRailItems,
  RAIL_ITEMS,
  useRailItems,
} from "@/sidebar/rail-items";
import { pluginIcon } from "@/shell/plugin-icon-component";
import { pageIcon } from "./frame/pages";
import { getPanel, usePanels, type PanelDef } from "@/registry/panel-registry";
import { TerminalSideList } from "./TerminalSideList";
import {
  markAdaptiveResourceUsed,
  runAdaptiveBackgroundTask,
} from "@/lib/adaptive-resource-budget";

import { kit } from "@/components/kit-looks";
// Heavy tab surfaces, kept out of the AppShell critical path.
const PluginsTab = lazy(() =>
  import("@/plugins/PluginsTab").then((m) => ({ default: m.PluginsTab })),
);

/** Download a likely next tab without starting a connection or mounting UI. */
export function preloadTabSurface(type: TabType): void {
  const loader = getTabType(type)?.preload;
  if (loader) runAdaptiveBackgroundTask("module", `tab:${type}`, loader);
}

export function markTabSurfaceUsed(type: TabType): void {
  markAdaptiveResourceUsed("module", `tab:${type}`);
}

function EmptyState({
  icon: Icon,
  messageKey,
}: {
  icon: React.ElementType;
  messageKey: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center flex-1 gap-3 p-6 text-center">
      <div
        className={`size-action-row rounded-pill flex items-center justify-center ${kit.hoverFill}`}
      >
        <Icon className="size-icon text-fg-dim" />
      </div>
      <span className="text-normal font-strong text-fg-dim">
        {t(messageKey)}
      </span>
    </div>
  );
}

function TabChunkFallback() {
  return <LoadingState className={`h-full w-full ${kit.content}`} />;
}

function withTabSuspense(node: React.ReactNode) {
  return <Suspense fallback={<TabChunkFallback />}>{node}</Suspense>;
}

/**
 * Host frame for rail panels opened as tabs. Panels expect a full-height flex
 * column like the sidebar gives them. The max width keeps forms readable on a
 * wide monitor instead of stretching them edge to edge.
 */
function PanelTabFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={`flex h-full w-full justify-center overflow-y-auto ${kit.content}`}
    >
      <div className="flex flex-col flex-1 min-h-0 w-full">{children}</div>
    </div>
  );
}

/** A tab's icon: the page's own icon, else its tab type's or rail item's. */
export function tabIconComponent(
  type: TabType,
): ComponentType<{ className?: string }> {
  if (type === "user-profile" || type === "admin-settings") return GearIcon;
  if (type === "split-screen") return SplitViewIcon;
  if (type === "plugins") return PlugIcon;
  const page = pageIcon(type);
  if (page) return page;
  const def = getTabType(type)?.icon;
  if (def) return def;
  const rail = [...RAIL_ITEMS, ...listRegisteredRailItems()].find(
    (item) => item.id === type,
  );
  return rail?.icon ? pluginIcon(rail.icon) : AppsIcon;
}

/** Every tab has an icon, so none sits bare in the tab bar. */
export function tabIcon(type: TabType) {
  const Icon = tabIconComponent(type);
  return <Icon className="size-icon" />;
}

/**
 * A plugin's tab: its registered component with the generic render props.
 * Unregistered types get the ownership placeholder in renderTabContent.
 */
const RegisteredTab = memo(function RegisteredTab({
  def,
  tab,
  isVisible,
  isFocusedPane,
  inSplit,
  shell,
}: {
  def: TabTypeDef;
  tab: Tab;
  isVisible: boolean;
  isFocusedPane: boolean;
  inSplit: boolean;
  shell: TabShellCallbacks;
}) {
  const { host, label } = tab;
  if (def.requiresHost && !host) {
    return (
      <EmptyState
        icon={ServerIcon}
        messageKey={def.noHostMessageKey ?? "hosts.noHostSelected"}
      />
    );
  }
  const Component = def.component;
  const content = (
    <Component
      tab={tab}
      host={host}
      sshHost={
        host
          ? (hostToSSHHost(host) as unknown as Record<string, unknown>)
          : undefined
      }
      label={label}
      isVisible={isVisible}
      isFocusedPane={isFocusedPane}
      inSplit={inSplit}
      handleRef={
        trackTabHandle(
          tab.terminalRef as React.RefObject<unknown> | undefined,
        ) ?? null
      }
      shell={shell}
    />
  );
  if (tab.type !== "terminal" && tab.type !== "local-terminal") {
    return withTabSuspense(
      def.panelFrame ? <PanelTabFrame>{content}</PanelTabFrame> : content,
    );
  }
  return withTabSuspense(
    <TerminalSideList tab={tab} isVisible={isVisible}>
      {def.panelFrame ? <PanelTabFrame>{content}</PanelTabFrame> : content}
    </TerminalSideList>,
  );
});

/** A rail panel opened as a tab when its plugin registers no tab of its own. */
const PanelAsTab = memo(function PanelAsTab({
  panel,
  isVisible,
  targetTab,
  shell,
  tabData,
}: {
  panel: PanelDef;
  isVisible: boolean;
  targetTab?: Tab;
  shell: TabShellCallbacks;
  tabData?: Record<string, unknown>;
}) {
  const Panel = panel.component;
  return withTabSuspense(
    <PanelTabFrame>
      <Panel
        targetTab={targetTab}
        active={isVisible}
        shell={shell}
        setEditing={noop}
        placement="tab"
        tabData={tabData}
      />
    </PanelTabFrame>,
  );
});

function noop() {}

interface TabRenderContext {
  shell: TabShellCallbacks;
  /** The terminal a panel shown as a tab sends commands to. */
  panelTargetTab?: Tab;
  isVisible?: boolean;
  isFocusedPane?: boolean;
  inSplit?: boolean;
}

/** A plugin may add its tab or panel after one of them is already open. */
export function useViewRegistrations() {
  useTabTypes();
  usePanels();
  useRailItems();
}

export function renderTabContent(tab: Tab, context: TabRenderContext) {
  const {
    shell,
    isVisible = true,
    isFocusedPane = true,
    inSplit = false,
  } = context;

  switch (tab.type) {
    case "split-screen":
      return null;

    case "plugins":
      return withTabSuspense(<PluginsTab />);

    case "user-profile":
    case "admin-settings":
      return null;

    default: {
      const def = getTabType(tab.type);
      // The home tab is empty until the layout gives it a tab type.
      if (!def && tab.type === "dashboard") return null;
      const panel = getPanel(tab.type);
      const opensPanel =
        panel &&
        !tab.host &&
        !tab.data &&
        listRegisteredRailItems().some(
          (item) => item.id === tab.type && item.kind !== "tab",
        );
      if (!def || opensPanel) {
        if (panel) {
          return (
            <PanelAsTab
              panel={panel}
              isVisible={isVisible}
              targetTab={context.panelTargetTab}
              shell={shell}
              tabData={tab.data}
            />
          );
        }
        return <PluginViewPlaceholder kind="tab" viewId={tab.type} />;
      }
      return (
        <RegisteredTab
          def={def}
          tab={tab}
          isVisible={isVisible}
          isFocusedPane={isFocusedPane}
          inSplit={inSplit}
          shell={shell}
        />
      );
    }
  }
}

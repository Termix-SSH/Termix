import * as React from "react";
import { createPortal } from "react-dom";
import { ToolTab } from "@/components/frame-kit";
import {
  ContainerIcon,
  DashboardIcon,
  FileDirectoryIcon,
  GraphIcon,
  NoteIcon,
  TerminalIcon,
} from "@/components/icons";
import { Pane, ToolRow } from "@/components/pane";
import { SplitHandle } from "@/components/split-handle";
import { useIsMobile } from "@/hooks/use-mobile";
import { EmptyPanePicker } from "@/shell/split/EmptyPanePicker";
import { SplitLayoutMenu } from "@/shell/split/SplitLayoutMenu";
import { SplitView, type SplitViewActions } from "@/shell/split/SplitView";
import { makeSplitTab, type SplitTab } from "@/shell/split/split-tabs";
import {
  createPane,
  createSplitNode,
  createSplitState,
  equalizeSplit,
  focusPane,
  listPanes,
  resizeSplit,
  swapPanes,
  toggleZoom,
} from "@/shell/split/split-tree";
import { registerHostAction } from "@/registry/host-contributions";
import type { Host, Tab } from "@/types/ui-types";
import { Section, type GalleryOpen } from "./component-sections";

const noop = () => {};

const HOSTS = [
  { id: 1, name: "web-01", ip: "10.0.0.11", username: "deploy", port: 22 },
  { id: 2, name: "db-01", ip: "10.0.0.12", username: "postgres", port: 22 },
  { id: 3, name: "backup", ip: "10.0.0.13", username: "root", port: 2222 },
] as unknown as Host[];

function sampleTab(id: string, type: string, host: Host): Tab {
  return {
    id,
    instanceId: id,
    type,
    label: host.name,
    host,
    openedAt: 0,
    parentSplitTabId: "split-gallery",
  } as Tab;
}

const TABS = [
  sampleTab("t-term", "terminal", HOSTS[0]),
  sampleTab("t-files", "file_manager", HOSTS[1]),
  {
    id: "t-free",
    instanceId: "t-free",
    type: "server_stats",
    label: "backup",
    host: HOSTS[2],
    openedAt: 0,
  } as Tab,
];

const TOOLS = [
  { type: "host-overview", label: "Overview", icon: DashboardIcon },
  { type: "terminal", label: "Terminal", icon: TerminalIcon },
  { type: "file_manager", label: "Files", icon: FileDirectoryIcon },
  { type: "docker", label: "Docker", icon: ContainerIcon },
  { type: "server_stats", label: "Host Metrics", icon: GraphIcon },
];

function firstSplit(): SplitTab {
  const root = createSplitNode(
    "row",
    [
      createSplitNode("column", [createPane("t-term"), createPane("t-files")]),
      createPane(null),
    ],
    [55, 45],
  );
  return makeSplitTab(
    "gallery",
    "Split 1",
    createSplitState(root, listPanes(root)[0].id),
  );
}

/** Sample host actions so the empty pane's host rows have their buttons. */
function useSampleHostActions() {
  React.useEffect(() => {
    const undo = TOOLS.slice(1).map((tool, order) =>
      registerHostAction({
        id: `gallery-${tool.type}`,
        titleKey: tool.label,
        icon: tool.icon,
        kind: order === 0 ? "connect" : "open",
        tabType: tool.type,
        order,
        when: () => true,
      }),
    );
    return () => {
      for (const off of undo) if (typeof off === "function") off();
    };
  }, []);
}

/** A real split view with sample tabs, pane tools and an empty pane. */
function SplitScreenSample() {
  const isMobile = useIsMobile();
  const [splitTab, setSplitTab] = React.useState(firstSplit);
  const [contentEls, setContentEls] = React.useState<
    Record<string, HTMLDivElement | null>
  >({});
  useSampleHostActions();
  const edit = (fn: (state: SplitTab["split"]) => SplitTab["split"]) =>
    setSplitTab((tab) => ({ ...tab, split: fn(tab.split) }));
  const actions: SplitViewActions = {
    focusPane: (paneId) => edit((state) => focusPane(state, paneId)),
    resize: (nodeId, sizes) =>
      edit((state) => resizeSplit(state, nodeId, sizes)),
    equalize: (nodeId) => edit((state) => equalizeSplit(state, nodeId)),
    splitPane: noop,
    closePane: noop,
    closeSession: noop,
    moveToTab: noop,
    showInPane: noop,
    swapPanes: (a, b) => edit((state) => swapPanes(state, a, b)),
    toggleZoom: (paneId) => edit((state) => toggleZoom(state, paneId)),
    resizeEnd: noop,
  };
  const onPaneContentRef = React.useCallback(
    (paneId: string, el: HTMLDivElement | null) =>
      setContentEls((els) =>
        els[paneId] === el ? els : { ...els, [paneId]: el },
      ),
    [],
  );
  const tabOf = new Map(
    listPanes(splitTab.split.root).map((pane) => [pane.id, pane.tabId]),
  );
  return (
    <div className="flex h-dialog flex-col overflow-hidden rounded-card line-box">
      <SplitView
        splitTab={splitTab}
        tabs={[...TABS, splitTab]}
        isMobile={isMobile}
        actions={actions}
        onPaneContentRef={onPaneContentRef}
        renderEmptyPane={(paneId) => (
          <EmptyPanePicker
            freeTabs={TABS.filter((tab) => !tab.parentSplitTabId)}
            hosts={HOSTS}
            newTabOptions={[
              { type: "notes", label: "Notes", icon: NoteIcon },
              { type: "local", label: "Local terminal", icon: TerminalIcon },
            ]}
            onPickTab={noop}
            onPickHost={noop}
            onOpenType={noop}
            onClosePane={() => actions.closePane(paneId)}
          />
        )}
        renderPaneTools={(paneId, paneIndex, tab) => (
          <div
            role="tablist"
            aria-label={`Pane ${paneIndex} tools`}
            className="contents"
          >
            {TOOLS.map((tool) => (
              <ToolTab
                key={tool.type}
                compact
                active={tab.type === tool.type}
                icon={<tool.icon />}
                onClick={() => actions.focusPane(paneId)}
              >
                {tool.label}
              </ToolTab>
            ))}
          </div>
        )}
      />
      {Object.entries(contentEls).map(([paneId, el]) =>
        el
          ? createPortal(
              <div className="size-full p-3 font-mono text-small text-fg-dim">
                {tabOf.get(paneId) === "t-term" ? "deploy@web-01:~$" : "/var"}
              </div>,
              el,
              paneId,
            )
          : null,
      )}
    </div>
  );
}

export function SplitSection({ open }: { open: GalleryOpen }) {
  const [left, setLeft] = React.useState(240);
  return (
    <Section id="split" title="Split screen">
      <div className="flex h-list overflow-hidden rounded-card line-box">
        <Pane className="shrink-0 p-3" style={{ width: left }}>
          Drag the line or focus it and use the arrow keys.
        </Pane>
        <Pane edge="start" className="relative min-w-0 flex-1 p-3">
          <SplitHandle
            label="Resize"
            onResize={(delta) =>
              setLeft((width) => Math.max(120, Math.min(480, width + delta)))
            }
          />
          The other side
        </Pane>
      </div>
      <div className="overflow-hidden rounded-card line-box">
        <ToolRow>
          <span className="min-w-0 flex-1 truncate text-fg-dim">
            The tool row's split menu
          </span>
          <SplitLayoutMenu
            activeIsSplit
            canAddPane
            onSplit={noop}
            onPreset={noop}
            defaultOpen={open === "menu"}
          />
        </ToolRow>
      </div>
      <SplitScreenSample />
    </Section>
  );
}

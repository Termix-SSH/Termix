import { CONTENT_ID } from "../frame/SkipLinks";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { SplitDropOverlay } from "@/shell/split/SplitDropOverlay";
import { lazyPart } from "@/lib/lazy-part";
import { SplitLayoutMenu } from "@/shell/split/SplitLayoutMenu";
import { PaneTools } from "@/shell/split/PaneTools";
import { useTabStageStore, useShell } from "@/shell/controller/shell-context";

const SplitView = lazyPart(() =>
  import("@/shell/split/SplitView").then((m) => m.SplitView),
);
const EmptyPanePicker = lazyPart(() =>
  import("@/shell/split/EmptyPanePicker").then((m) => m.EmptyPanePicker),
);

/**
 * The area tabs show in: the active tab, or the active split's panes, plus
 * the drop zones for dragging a tab or pane into a split. A layout places it
 * wherever its main area is. Tabs are never mounted here, only moved in, so
 * moving or remounting the stage keeps every session alive.
 */
export function TabStage({ className }: { className?: string }) {
  const shell = useShell((shell) => ({
    split: shell.split.active,
    emptyPane: shell.split.emptyPane,
    activeFull: shell.split.activeFull,
    viewActions: shell.split.viewActions,
    handleAction: shell.split.handleAction,
    tabs: shell.tabs.list,
    hosts: shell.hosts.list,
    isMobile: shell.isMobile,
  }));
  const store = useTabStageStore();
  // The area below the tab bar, where tabs and panes are dropped to split.
  const mainAreaRef = useRef<HTMLDivElement>(null);
  const activeSplit = shell.split;
  const empty = shell.emptyPane;

  return (
    <div
      ref={mainAreaRef}
      id={CONTENT_ID}
      tabIndex={-1}
      className={cn(
        "relative flex flex-col flex-1 min-h-0 overflow-hidden outline-none",
        className,
      )}
    >
      {activeSplit && (
        <div className="absolute inset-0 flex flex-col">
          {/* Detach the split as a unit so removing one flex item cannot
              expand a sibling before its pane ref captures the size. */}
          <SplitView
            key={activeSplit.id}
            splitTab={activeSplit}
            tabs={shell.tabs}
            isMobile={shell.isMobile}
            actions={shell.viewActions(activeSplit.id)}
            onPaneContentRef={store.setPaneEl}
            renderEmptyPane={(paneId) => (
              <EmptyPanePicker
                freeTabs={empty.freeTabs}
                hosts={shell.hosts}
                newTabOptions={empty.newTabOptions}
                onPickTab={(tabId) =>
                  empty.pickTab(activeSplit.id, paneId, tabId)
                }
                onPickHost={(host, pick) =>
                  empty.pickHost(activeSplit.id, paneId, host, pick)
                }
                onOpenType={(type) =>
                  empty.openType(activeSplit.id, paneId, type)
                }
                onClosePane={() => empty.closePane(activeSplit.id, paneId)}
              />
            )}
            renderPaneLayout={(paneId) => (
              <SplitLayoutMenu
                activeIsSplit
                canAddPane={!shell.activeFull}
                onSplit={(edge) =>
                  shell.viewActions(activeSplit.id).splitPane(paneId, edge)
                }
                onPreset={(presetId) =>
                  shell.handleAction({ kind: "preset", presetId })
                }
              />
            )}
            renderPaneTools={(paneId, paneIndex, tab) => (
              <PaneTools paneId={paneId} paneIndex={paneIndex} tab={tab} />
            )}
          />
        </div>
      )}
      <SplitDropOverlay containerRef={mainAreaRef} />

      {/* Normal-view container. Tab nodes are moved in here (or into pane
      elements) by TabPortals. Hidden while a split is active. */}
      <div
        ref={store.setNormalView}
        data-slot="tab-stage"
        className="absolute inset-0"
        style={
          activeSplit
            ? { visibility: "hidden", pointerEvents: "none", zIndex: -1 }
            : undefined
        }
      />
    </div>
  );
}

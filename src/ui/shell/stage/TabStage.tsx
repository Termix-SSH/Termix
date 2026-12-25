import { CONTENT_ID } from "../frame/SkipLinks";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import { SplitView } from "@/shell/split/SplitView";
import { SplitDropOverlay } from "@/shell/split/SplitDropOverlay";
import { lazyPart } from "@/lib/lazy-part";
import { SplitLayoutMenu } from "@/shell/split/SplitLayoutMenu";
import { PaneTools } from "@/shell/split/PaneTools";
import {
  useShellController,
  useTabStageStore,
} from "@/shell/controller/shell-context";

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
  const shell = useShellController();
  const store = useTabStageStore();
  // The area below the tab bar, where tabs and panes are dropped to split.
  const mainAreaRef = useRef<HTMLDivElement>(null);
  const activeSplit = shell.split.active;
  const empty = shell.split.emptyPane;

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
            tabs={shell.tabs.list}
            isMobile={shell.isMobile}
            actions={shell.split.viewActions(activeSplit.id)}
            onPaneContentRef={store.setPaneEl}
            renderEmptyPane={(paneId) => (
              <EmptyPanePicker
                freeTabs={empty.freeTabs}
                hosts={shell.hosts.list}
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
                canAddPane={!shell.split.activeFull}
                onSplit={(edge) =>
                  shell.split
                    .viewActions(activeSplit.id)
                    .splitPane(paneId, edge)
                }
                onPreset={(presetId) =>
                  shell.split.handleAction({ kind: "preset", presetId })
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

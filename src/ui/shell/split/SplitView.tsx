import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/button";
import { Pane } from "@/components/pane";
import { SplitHandle } from "@/components/split-handle";
import { cn } from "@/lib/utils";
import type { LayoutNode, PaneNode, SplitNode, Tab } from "@/types/ui-types";
import type { SplitTab } from "./split-tabs";
import { listPanes, moveDivider, shownPanes } from "./split-tree";
import {
  PaneHeader,
  PaneIndex,
  type PaneContext,
  type SplitViewActions,
} from "./PaneHeader";
import { tabLabel } from "@/shell/split/tab-label";

import { kit } from "@/components/kit-looks";

export type { SplitViewActions } from "./PaneHeader";

const PaneView = memo(function PaneView({
  pane,
  ctx,
}: {
  pane: PaneNode;
  ctx: PaneContext;
}) {
  const tab = pane.tabId ? (ctx.tabsById.get(pane.tabId) ?? null) : null;
  const focused = ctx.splitTab.split.focusedPaneId === pane.id;
  const { onPaneContentRef, actions } = ctx;
  const paneId = pane.id;
  const contentRef = useCallback(
    (el: HTMLDivElement | null) => onPaneContentRef(paneId, el),
    [paneId, onPaneContentRef],
  );
  const paneRef = useRef<HTMLDivElement>(null);
  const focusRef = useRef(actions.focusPane);
  focusRef.current = actions.focusPane;

  // Native listeners, not React props: a tab's content is a portal that the
  // shell moves in here by hand, so React sends its events elsewhere.
  useEffect(() => {
    const el = paneRef.current;
    if (!el) return;
    const focus = () => focusRef.current(paneId);
    el.addEventListener("pointerdown", focus, true);
    el.addEventListener("focusin", focus);
    return () => {
      el.removeEventListener("pointerdown", focus, true);
      el.removeEventListener("focusin", focus);
    };
  }, [paneId]);

  return (
    <div
      ref={paneRef}
      data-split-pane-id={pane.id}
      data-split-focused={focused}
      className={`relative flex size-full min-h-0 min-w-0 flex-col overflow-hidden ${kit.content}`}
    >
      <PaneHeader pane={pane} tab={tab} focused={focused} ctx={ctx} />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {tab ? (
          <div ref={contentRef} className="absolute inset-0" />
        ) : (
          ctx.renderEmptyPane(pane.id, ctx.paneIndexById.get(pane.id) ?? 0)
        )}
        {ctx.resizing && <div className="absolute inset-0 z-10" />}
      </div>
    </div>
  );
});

/** The sizes of one split's children while its divider is dragged. */
interface DividerDrag {
  total: number;
  start: number[];
  moved: number;
  sizes: number[];
  cells: HTMLElement[];
}

function Divider({
  node,
  index,
  ctx,
}: {
  node: SplitNode;
  index: number;
  ctx: PaneContext;
}) {
  const { t } = useTranslation();
  const row = node.direction === "row";
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<DividerDrag | null>(null);

  // Measures once; moves then write the sizes straight to the page, and the
  // split saves them once when the drag ends.
  function begin(): DividerDrag | null {
    const parent = ref.current?.parentElement;
    if (!parent) return null;
    const rect = parent.getBoundingClientRect();
    const cells = [...parent.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && el.dataset.splitCell !== undefined,
    );
    drag.current = {
      total: row ? rect.width : rect.height,
      start: node.sizes,
      moved: 0,
      sizes: node.sizes,
      cells,
    };
    return drag.current;
  }

  function onResizeStart() {
    begin();
    ctx.setResizing(true);
  }

  function onResize(delta: number) {
    const state = drag.current ?? begin();
    if (!state || state.total <= 0) return;
    state.moved += delta;
    state.sizes = moveDivider(
      state.start,
      index,
      (state.moved / state.total) * 100,
    );
    state.sizes.forEach((size, i) => {
      const cell = state.cells[i];
      if (cell) cell.style.flex = `${size} 1 0%`;
    });
  }

  function onResizeEnd() {
    const state = drag.current;
    drag.current = null;
    if (state && state.sizes !== state.start) {
      ctx.actions.resize(node.id, state.sizes);
    }
    ctx.setResizing(false);
    ctx.actions.resizeEnd();
  }

  return (
    <Pane
      ref={ref}
      data-split-divider=""
      edge={row ? "start" : "top"}
      className="relative z-20 shrink-0"
    >
      <SplitHandle
        orientation={row ? "vertical" : "horizontal"}
        label={t("splitScreen.resize")}
        title={t("splitScreen.dividerHint")}
        onResizeStart={onResizeStart}
        onResize={onResize}
        onResizeEnd={onResizeEnd}
        onDoubleClick={() => {
          ctx.actions.equalize(node.id);
          ctx.actions.resizeEnd();
        }}
      />
    </Pane>
  );
}

function NodeView({ node, ctx }: { node: LayoutNode; ctx: PaneContext }) {
  if (node.kind === "pane") return <PaneView pane={node} ctx={ctx} />;
  const row = node.direction === "row";
  return (
    <div
      className={`flex size-full min-h-0 min-w-0 ${row ? "flex-row" : "flex-col"}`}
    >
      {node.children.map((child, index) => (
        <React.Fragment key={child.id}>
          <div
            data-split-cell=""
            className="relative min-h-0 min-w-0 overflow-hidden"
            style={{ flex: `${node.sizes[index]} 1 0%` }}
          >
            <NodeView node={child} ctx={ctx} />
          </div>
          {index < node.children.length - 1 && (
            <Divider node={node} index={index} ctx={ctx} />
          )}
        </React.Fragment>
      ))}
    </div>
  );
}

function MobilePaneStrip({ ctx }: { ctx: PaneContext }) {
  const { t } = useTranslation();
  const panes = listPanes(ctx.splitTab.split.root);
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 overflow-x-auto p-1 scrollbar-none",
        kit.frame,
        kit.lineBottom,
      )}
    >
      {panes.map((pane) => {
        const tab = pane.tabId ? ctx.tabsById.get(pane.tabId) : undefined;
        const active = ctx.splitTab.split.focusedPaneId === pane.id;
        const index = ctx.paneIndexById.get(pane.id) ?? 0;
        return (
          <Button
            key={pane.id}
            variant="ghost"
            aria-pressed={active}
            className="min-w-0 max-w-form-label px-2"
            onClick={() => ctx.actions.focusPane(pane.id)}
          >
            <PaneIndex index={index} focused={active} />
            <span className="truncate">
              {tab ? tabLabel(tab) : t("splitScreen.emptyTitle")}
            </span>
          </Button>
        );
      })}
    </div>
  );
}

/**
 * A split tab's panes. Each pane with a tab renders an empty host element;
 * the shell moves the tab's own DOM node into it, so switching panes never
 * remounts a session.
 */
export function SplitView({
  splitTab,
  tabs,
  isMobile,
  actions,
  onPaneContentRef,
  renderEmptyPane,
  renderPaneTools,
  renderPaneLayout,
}: {
  splitTab: SplitTab;
  tabs: Tab[];
  isMobile: boolean;
  actions: SplitViewActions;
  onPaneContentRef: (paneId: string, el: HTMLDivElement | null) => void;
  renderEmptyPane: (paneId: string, paneIndex: number) => React.ReactNode;
  /** A host pane's own tool row. */
  renderPaneTools?: (
    paneId: string,
    paneIndex: number,
    tab: Tab,
  ) => React.ReactNode;
  renderPaneLayout?: (paneId: string) => React.ReactNode;
}) {
  const [resizing, setResizing] = useState(false);
  const focusRef = useRef(actions.focusPane);
  focusRef.current = actions.focusPane;

  // A click into an iframe (a web page tab) sends no pointer event to this
  // document, only a blur on the window. The focused iframe says which pane.
  useEffect(() => {
    const onBlur = () =>
      setTimeout(() => {
        const active = document.activeElement;
        if (!(active instanceof HTMLIFrameElement)) return;
        const pane = active.closest<HTMLElement>("[data-split-pane-id]");
        const paneId = pane?.dataset.splitPaneId;
        if (paneId) focusRef.current(paneId);
      }, 0);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, []);
  const panes = listPanes(splitTab.split.root);
  const paneIndexById = new Map(panes.map((pane, i) => [pane.id, i + 1]));
  const tabsById = new Map(tabs.map((tab) => [tab.id, tab]));
  const freeTabs = tabs.filter(
    (tab) =>
      !tab.parentSplitTabId &&
      tab.type !== "dashboard" &&
      tab.type !== splitTab.type,
  );
  const ctx: PaneContext = {
    splitTab,
    tabsById,
    freeTabs,
    paneIndexById,
    paneCount: panes.length,
    isMobile,
    resizing,
    actions,
    onPaneContentRef,
    renderEmptyPane,
    renderPaneTools,
    renderPaneLayout,
    setResizing,
  };

  const shown = shownPanes(splitTab.split, isMobile);
  const single = shown.length === 1 && panes.length > 1 ? shown[0] : null;

  return (
    <div
      className={`flex size-full min-h-0 flex-col overflow-hidden ${resizing ? "select-none" : ""}`}
      data-split-view={splitTab.id}
    >
      {isMobile && panes.length > 1 && <MobilePaneStrip ctx={ctx} />}
      <div className="relative min-h-0 flex-1">
        {single ? (
          <PaneView key={single.id} pane={single} ctx={ctx} />
        ) : (
          <NodeView node={splitTab.split.root} ctx={ctx} />
        )}
      </div>
    </div>
  );
}

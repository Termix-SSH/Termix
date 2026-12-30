import type { TFunction } from "i18next";
import { toast } from "sonner";
import { mirrored } from "@/i18n/direction";
import { createId } from "@/lib/create-id";
import type { Host } from "@/types/ui-types";
import {
  type HostActionDef,
  runHostAction,
} from "@/registry/host-contributions";
import type { TabShellCallbacks } from "@/registry/tab-registry";
import type { SplitViewActions } from "@/shell/split/SplitView";
import type { PickHostTarget } from "@/shell/split/EmptyPanePicker";
import {
  canJoinSplit,
  isSplitTab,
  makeSplitTab,
  nextSplitNumber,
  paneToolMove,
  splitTabOf,
  type PaneToolPick,
  type SplitTab,
  type TabSplitAction,
} from "@/shell/split/split-tabs";
import {
  addPaneAtEdge,
  assignTab,
  createPane,
  createSplitNode,
  createSplitState,
  equalizeSplit,
  findPaneByTab,
  focusPane,
  listPanes,
  MAX_PANES,
  movePane,
  neighborPane,
  resizeSplit,
  splitPane,
  swapPanes,
  toggleZoom,
  type NavDirection,
  type PaneEdge,
  type PaneRect,
  type SplitState,
} from "@/shell/split/split-tree";
import {
  applyPreset,
  buildPreset,
  type SplitPresetId,
} from "@/shell/split/split-presets";
import type { SplitDragSource, SplitDropHover } from "@/shell/split/split-drag";
import type { SplitOpenTarget } from "@/shell/split/split-targets";
import type { TabActions } from "./tab-actions";
import type { TabsStore } from "./tabs-state";

/** How long the pane the user picked waits for a tab to open into it. */
const PENDING_TARGET_MS = 60_000;
/** How long a click in the tool row aims what it opens at the focused pane. */
const AIM_MS = 3000;

/** Everything that can be done to splits. Stable across renders. */
export function createSplitActions({
  store,
  t,
  tabActions,
  callbacks,
  resizeAllTerminals,
}: {
  store: TabsStore;
  t: TFunction;
  tabActions: Pick<TabActions, "closeTab" | "openMultiInstanceTab">;
  callbacks: TabShellCallbacks;
  resizeAllTerminals: () => number;
}) {
  const find = (id: string) => store.get().tabs.find((tab) => tab.id === id);

  /** The split in front, if the tab in front is one. */
  function activeSplit(): SplitTab | null {
    const active = find(store.get().activeId);
    return isSplitTab(active) ? active : null;
  }

  function editSplit(
    splitTabId: string,
    edit: (state: SplitState) => SplitState | null,
  ): void {
    store.dispatch({ type: "splitEdit", splitTabId, edit });
  }

  /** Aims the next opened tab at a pane. */
  function targetPane(
    splitTabId: string,
    paneId: string,
    ttl = PENDING_TARGET_MS,
  ): void {
    const aim = { splitTabId, paneId, until: Date.now() + ttl };
    store.dispatch({ type: "aim", aim });
  }

  function placeTab(splitTabId: string, paneId: string, tabId: string): void {
    store.dispatch({ type: "place", splitTabId, paneId, tabId });
  }

  function warnSplitFull(): void {
    toast.error(t("splitScreen.maxPanes", { count: MAX_PANES }));
  }

  /** Grows a split with `grow`, which gives null when it is full. */
  function growSplit(
    splitTabId: string,
    grow: (state: SplitState) => { state: SplitState } | null,
  ): void {
    editSplit(splitTabId, (state) => {
      const result = grow(state);
      if (!result) warnSplitFull();
      return result ? result.state : state;
    });
  }

  function openSplitTab(state: SplitState): SplitTab {
    const label = (number: number) => t("splitScreen.defaultLabel", { number });
    const number = nextSplitNumber(store.get().tabs, label);
    const splitTab = makeSplitTab(createId(), label(number), state);
    store.dispatch({ type: "splitAdd", split: splitTab });
    return splitTab;
  }

  /** A new split of `tabId` (or of an empty pane) with a fresh pane at `edge`. */
  function startSplit(tabId: string | null, edge: PaneEdge): SplitTab {
    const own = createPane(tabId);
    const fresh = createPane();
    const leading = edge === "left" || edge === "top";
    const root = createSplitNode(
      edge === "left" || edge === "right" ? "row" : "column",
      leading ? [fresh, own] : [own, fresh],
    );
    return openSplitTab(createSplitState(root, fresh.id));
  }

  function splitPaneOf(
    splitTabId: string,
    paneId: string,
    edge: PaneEdge,
  ): void {
    growSplit(splitTabId, (state) => splitPane(state, paneId, edge));
    store.dispatch({ type: "activate", id: splitTabId });
  }

  /**
   * Splits a tab: a split grows at its focused pane, a tab inside a split
   * grows at its own pane, anything else becomes a new split.
   */
  function splitTabAt(tabId: string, edge: PaneEdge): void {
    const tab = find(tabId);
    if (!tab) return;
    if (isSplitTab(tab)) {
      splitPaneOf(tab.id, tab.split.focusedPaneId, edge);
      return;
    }
    const parent = splitTabOf(store.get().tabs, tabId);
    const pane = parent ? findPaneByTab(parent.split, tabId) : undefined;
    if (parent && pane) {
      splitPaneOf(parent.id, pane.id, edge);
      return;
    }
    startSplit(canJoinSplit(tab) ? tab.id : null, edge);
  }

  function applyLayoutPreset(presetId: SplitPresetId): void {
    const active = find(store.get().activeId);
    if (isSplitTab(active)) {
      editSplit(active.id, (state) => applyPreset(state, presetId));
      return;
    }
    const root = buildPreset(
      presetId,
      active && canJoinSplit(active) ? [active.id] : [],
    );
    openSplitTab(createSplitState(root));
  }

  /** Closes a split tab, sending its tabs back to the tab bar. */
  function unsplit(splitTabId: string): void {
    store.dispatch({ type: "unsplit", splitTabId });
  }

  /** Removes a pane; its tab, if any, goes back to the tab bar. */
  function closePane(splitTabId: string, paneId: string): void {
    store.dispatch({ type: "closePane", splitTabId, paneId });
  }

  function handleAction(action: TabSplitAction): void {
    switch (action.kind) {
      // Menus and drops name a side of the screen; the tree counts from the
      // start.
      case "split":
        splitTabAt(action.tabId, mirrored(action.edge));
        break;
      case "splitActive":
        splitTabAt(store.get().activeId, mirrored(action.edge));
        break;
      case "preset":
        applyLayoutPreset(action.presetId);
        break;
      case "unsplit":
        unsplit(action.splitTabId);
        break;
      case "addToPane":
        placeTab(action.splitTabId, action.paneId, action.tabId);
        break;
      case "addPane":
        growSplit(action.splitTabId, (state) =>
          addPaneAtEdge(state, mirrored(action.edge), action.tabId),
        );
        store.dispatch({ type: "activate", id: action.splitTabId });
        break;
    }
  }

  /** "Open in split" from the host list: aim the next tab, then open it. */
  function openInSplit(target: SplitOpenTarget, open: () => void): void {
    if (target.kind === "pane") {
      targetPane(target.splitTabId, target.paneId);
    } else if (target.kind === "newPane") {
      const split = find(target.splitTabId);
      if (!isSplitTab(split)) return;
      const result = addPaneAtEdge(split.split, "right");
      if (!result) {
        warnSplitFull();
        return;
      }
      editSplit(split.id, () => result.state);
      store.dispatch({ type: "activate", id: split.id });
      targetPane(split.id, result.paneId);
    } else {
      const active = find(store.get().activeId);
      if (!active || !canJoinSplit(active)) return;
      const splitTab = startSplit(active.id, "right");
      targetPane(splitTab.id, splitTab.split.focusedPaneId);
    }
    open();
  }

  /** A tab dragged to a side of a tab that is not split yet. */
  function splitByDrop(tabId: string, edge: PaneEdge): void {
    const active = find(store.get().activeId);
    const other =
      active && canJoinSplit(active) && active.id !== tabId ? active.id : null;
    const dragged = createPane(tabId);
    const rest = createPane(other);
    const leading = edge === "left" || edge === "top";
    const root = createSplitNode(
      edge === "left" || edge === "right" ? "row" : "column",
      leading ? [dragged, rest] : [rest, dragged],
    );
    openSplitTab(createSplitState(root, dragged.id));
  }

  /** A tab or pane dropped on the main area. */
  function drop(source: SplitDragSource, hover: SplitDropHover): void {
    const target = mirrored(hover.target);
    const { paneId } = hover;
    if (source.kind === "pane") {
      if (!paneId) return;
      editSplit(source.splitTabId, (state) =>
        movePane(state, source.paneId, paneId, target),
      );
      return;
    }
    if (paneId === null) {
      if (target !== "center") splitByDrop(source.tabId, target);
      return;
    }
    const active = activeSplit();
    if (!active) return;
    if (target === "center") {
      placeTab(active.id, paneId, source.tabId);
      return;
    }
    growSplit(active.id, (state) =>
      splitPane(state, paneId, target, source.tabId),
    );
  }

  function splitActive(edge: "right" | "bottom"): void {
    splitTabAt(store.get().activeId, edge);
  }

  /** Focuses the pane next to the focused one, by where it is on screen. */
  function navigate(direction: NavDirection): boolean {
    const active = activeSplit();
    if (!active) return false;
    const view = document.querySelector(`[data-split-view="${active.id}"]`);
    if (!view) return false;
    const rects: Record<string, PaneRect> = {};
    view.querySelectorAll<HTMLElement>("[data-split-pane-id]").forEach((el) => {
      const id = el.dataset.splitPaneId;
      if (id) rects[id] = el.getBoundingClientRect();
    });
    const next = neighborPane(active.split.focusedPaneId, direction, rects);
    if (next) editSplit(active.id, (state) => focusPane(state, next));
    return true;
  }

  function zoomFocused(): boolean {
    const active = activeSplit();
    if (!active || listPanes(active.split.root).length < 2) return false;
    editSplit(active.id, (state) => toggleZoom(state, state.focusedPaneId));
    return true;
  }

  function closeFocusedPane(): void {
    const active = activeSplit();
    if (active) closePane(active.id, active.split.focusedPaneId);
  }

  const views = new Map<string, SplitViewActions>();
  /** The same object per split, so its view does not redraw for nothing. */
  function viewActions(splitTabId: string): SplitViewActions {
    let actions = views.get(splitTabId);
    if (actions) return actions;
    actions = {
      focusPane: (paneId) =>
        editSplit(splitTabId, (state) => focusPane(state, paneId)),
      resize: (nodeId, sizes) =>
        editSplit(splitTabId, (state) => resizeSplit(state, nodeId, sizes)),
      equalize: (nodeId) =>
        editSplit(splitTabId, (state) => equalizeSplit(state, nodeId)),
      splitPane: (paneId, edge) => splitPaneOf(splitTabId, paneId, edge),
      closePane: (paneId) => closePane(splitTabId, paneId),
      closeSession: (tabId) => void tabActions.closeTab(tabId),
      moveToTab: (paneId) => closePane(splitTabId, paneId),
      showInPane: (paneId, tabId) => {
        if (tabId) placeTab(splitTabId, paneId, tabId);
        else editSplit(splitTabId, (s) => assignTab(s, paneId, null));
      },
      swapPanes: (firstId, secondId) =>
        editSplit(splitTabId, (state) => swapPanes(state, firstId, secondId)),
      toggleZoom: (paneId) =>
        editSplit(splitTabId, (state) => toggleZoom(state, paneId)),
      resizeEnd: () => resizeAllTerminals(),
    };
    views.set(splitTabId, actions);
    return actions;
  }

  // Picking a host for a pane always starts a new session, so it never pulls
  // a session out of the tab bar or another split.
  const pickerShell: TabShellCallbacks = {
    ...callbacks,
    openTab: (host, type, options) =>
      callbacks.openTab(host, type, { ...options, forceNewTab: true }),
  };

  /** A host tool picked in a pane, or in the main tool row for the focused one. */
  function showTool(
    paneId: string,
    host: Host,
    pick: PaneToolPick,
    action?: HostActionDef,
  ): void {
    const split = activeSplit();
    if (!split) return;
    const move = paneToolMove(store.get().tabs, split, paneId, host.id, pick);
    switch (move.kind) {
      case "stay":
        editSplit(split.id, (state) => focusPane(state, paneId));
        break;
      case "focus":
        editSplit(split.id, (state) => focusPane(state, move.paneId));
        break;
      case "show":
        store.dispatch({ type: "activate", id: move.tabId });
        break;
      case "move":
        placeTab(split.id, paneId, move.tabId);
        break;
      case "open":
        targetPane(split.id, paneId);
        if (action) runHostAction(action, host, pickerShell);
        else if ("type" in pick) pickerShell.openTab(host, pick.type);
        break;
    }
  }

  function aimFocusedPane(): void {
    const split = activeSplit();
    if (split) targetPane(split.id, split.split.focusedPaneId, AIM_MS);
  }

  return {
    handleAction,
    viewActions,
    showTool,
    aimFocusedPane,
    openInSplit,
    drop,
    splitActive,
    navigate,
    zoomFocused,
    closeFocusedPane,
    emptyPane: {
      pickTab: placeTab,
      pickHost: (
        splitTabId: string,
        paneId: string,
        host: Host,
        pick: PickHostTarget,
      ) => {
        targetPane(splitTabId, paneId);
        if ("item" in pick) {
          const item = pick.action
            .items?.(host)
            .find((candidate) => candidate.id === pick.item.id);
          item?.run(host, pickerShell);
        } else {
          runHostAction(pick.action, host, pickerShell);
        }
      },
      openType: (splitTabId: string, paneId: string, type: string) => {
        targetPane(splitTabId, paneId);
        tabActions.openMultiInstanceTab(type);
      },
      closePane,
    },
  };
}

export type SplitActions = ReturnType<typeof createSplitActions>;

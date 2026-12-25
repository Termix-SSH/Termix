import { createListeners } from "@/lib/listeners";
import type { Tab } from "@/types/ui-types";

import { kit } from "@/components/kit-looks";
/**
 * Where tab content lives in the DOM.
 *
 * Every tab gets one stable node, created once and kept while the tab lives.
 * React portals the tab into that node and never changes the portal target,
 * since changing it remounts the tab (and drops a live terminal). The node is
 * moved with plain DOM between the stage's normal view and pane elements, or
 * left detached while no stage is mounted, e.g. while a layout is swapped.
 */
export interface TabStageStore {
  getNode: (tabId: string, ownBackground: boolean) => HTMLDivElement;
  /** Tab ids in the order their portals render: append only, never reordered. */
  portalOrder: (tabs: Tab[]) => Tab[];
  paneEls: Map<string, HTMLDivElement>;
  setPaneEl: (paneId: string, el: HTMLDivElement | null) => void;
  normalView: () => HTMLDivElement | null;
  setNormalView: (el: HTMLDivElement | null) => void;
  /** Moves every node where it belongs and sets its visibility. */
  place: (
    tabs: Tab[],
    activeTabId: string,
    paneIdByTabId: Map<string, string>,
    ownBackground: (tab: Tab) => boolean,
  ) => void;
  subscribe: (listener: () => void) => () => void;
  version: () => number;
}

function moveInto(parent: HTMLElement, node: HTMLElement) {
  const target = parent as HTMLElement & {
    moveBefore?: (node: Node, child: Node | null) => void;
  };
  if (target.moveBefore && parent.isConnected && node.isConnected) {
    try {
      target.moveBefore(node, null);
      return;
    } catch {
      // Fall back to a normal move.
    }
  }
  parent.appendChild(node);
}

function pinSize(node: HTMLElement, width: number, height: number) {
  if (!width || !height) return;
  node.style.inset = "0 auto auto 0";
  node.style.width = `${width}px`;
  node.style.height = `${height}px`;
}

function unpinSize(node: HTMLElement) {
  node.style.inset = "0";
  node.style.width = "";
  node.style.height = "";
}

export function createTabStageStore(): TabStageStore {
  const nodes = new Map<string, HTMLDivElement>();
  const paneEls = new Map<string, HTMLDivElement>();
  const listeners = createListeners();
  let normalView: HTMLDivElement | null = null;
  let version = 0;
  let order: string[] = [];

  const bump = () => {
    version += 1;
    listeners.emit();
  };

  function getNode(tabId: string, ownBackground: boolean) {
    let el = nodes.get(tabId);
    if (!el) {
      el = document.createElement("div");
      el.style.position = "absolute";
      el.style.inset = "0";
      // Hidden can still be scrolled by a jump to something inside.
      el.style.overflow = "clip";
      if (!ownBackground) el.classList.add(kit.content);
      nodes.set(tabId, el);
    }
    return el;
  }

  // Portal render order for tab content, kept independent of the tab bar's
  // visual order. Reordering tabs in the bar reorders `tabs`, and mapping
  // that array directly to portals reshuffles the Suspense-wrapped portal
  // children's sibling order in the fiber tree, React then runs its
  // Offscreen disconnect/reconnect pass on the ones that moved, which tears
  // down and rebuilds every passive effect underneath (including
  // react-xtermjs's terminal-creation effect), dropping the live terminal
  // and its WebSocket. Portal position doesn't need to track tab order at
  // all, so we only ever append new ids and drop closed ones here.
  function portalOrder(tabs: Tab[]) {
    const liveIds = new Set(tabs.map((t) => t.id));
    order = order.filter((id) => liveIds.has(id));
    const known = new Set(order);
    for (const tab of tabs) {
      if (!known.has(tab.id)) order.push(tab.id);
    }
    return order
      .map((id) => tabs.find((t) => t.id === id))
      .filter((t): t is Tab => t !== undefined);
  }

  function setPaneEl(paneId: string, el: HTMLDivElement | null) {
    if (el) {
      if (paneEls.get(paneId) === el) return;
      paneEls.set(paneId, el);
    } else {
      const old = paneEls.get(paneId);
      if (!old) return;
      paneEls.delete(paneId);
      if (normalView?.isConnected && old.isConnected) {
        for (const node of nodes.values()) {
          if (node.parentElement !== old) continue;
          pinSize(node, old.offsetWidth, old.offsetHeight);
          moveInto(normalView, node);
        }
      }
    }
    bump();
  }

  function setNormalView(el: HTMLDivElement | null) {
    if (normalView === el) return;
    normalView = el;
    bump();
  }

  function place(
    tabs: Tab[],
    activeTabId: string,
    paneIdByTabId: Map<string, string>,
    ownBackground: (tab: Tab) => boolean,
  ) {
    const tabIds = new Set(tabs.map((t) => t.id));

    // Remove nodes for closed tabs
    for (const [id, node] of nodes) {
      if (!tabIds.has(id)) {
        node.remove();
        nodes.delete(id);
      }
    }

    for (const tab of tabs) {
      const isTerminal = ownBackground(tab);
      const node = getNode(tab.id, isTerminal);
      const paneId = paneIdByTabId.get(tab.id);
      const paneEl = paneId ? paneEls.get(paneId) : undefined;
      const inPane = !!paneId;
      const activeInline = !inPane && tab.id === activeTabId;

      if ((inPane && paneEl) || activeInline) unpinSize(node);

      if (inPane && paneEl) {
        if (node.parentElement !== paneEl) moveInto(paneEl, node);
        node.style.visibility = "visible";
        node.style.pointerEvents = "auto";
        node.style.display = "";
        node.style.zIndex = "";
        node.style.contentVisibility = "";
        continue;
      }
      // With no stage mounted the node stays where it is, still rendered.
      if (normalView && node.parentElement !== normalView) {
        moveInto(normalView, node);
      }
      if (isTerminal) {
        node.style.display = "";
        node.style.visibility = activeInline ? "visible" : "hidden";
        node.style.pointerEvents = activeInline ? "auto" : "none";
        node.style.zIndex = activeInline ? "1" : "0";
        // xterm renders to a <canvas>; visibility:hidden alone can still let
        // a stale composited frame flash through for a tick when switching
        // to/from a non-terminal tab. content-visibility:hidden fully skips
        // painting the subtree while keeping its layout box intact, so
        // fitAddon.fit() still sees correct dimensions once it's shown again.
        node.style.contentVisibility = activeInline ? "" : "hidden";
      } else {
        node.style.visibility = "";
        node.style.pointerEvents = "";
        node.style.zIndex = activeInline ? "2" : "";
        node.style.display = activeInline ? "" : "none";
      }
    }
  }

  return {
    getNode,
    portalOrder,
    paneEls,
    setPaneEl,
    normalView: () => normalView,
    setNormalView,
    place,
    subscribe: listeners.subscribe,
    version: () => version,
  };
}

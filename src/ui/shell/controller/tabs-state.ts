import type { Host, SplitState, Tab, WorkspacePayload } from "@/types/ui-types";
import { createListeners } from "@/lib/listeners";
import { clusterGroups } from "@/shell/tab-groups";
import { arrangeOpened } from "@/shell/workspace";
import {
  addSplitTab,
  canJoinSplit,
  closeSplitTab,
  isSplitTab,
  placeTabInPane,
  removeTab,
  restoreSplitTabs,
  splitTabOf,
  updateSplit,
  type SplitTab,
} from "@/shell/split/split-tabs";
import {
  findPane,
  findPaneByTab,
  focusPane,
  listPanes,
  removePane,
} from "@/shell/split/split-tree";

/**
 * The open tabs and everything that has to change with them. Every change goes
 * through tabsReducer, so odd orders of events can be tested without a browser.
 */

export const HOME_ID = "dashboard";

export function dashboardTab(label: string): Tab {
  return {
    id: HOME_ID,
    instanceId: HOME_ID,
    type: "dashboard",
    label,
    openedAt: Date.now(),
  };
}

/** The pane the next opened tab should fill, and until when that holds. */
interface PaneAim {
  splitTabId: string;
  paneId: string;
  until: number;
}

export interface TabsModel {
  tabs: Tab[];
  activeId: string;
  /** Tabs in the order they were last in front, newest last. */
  recent: string[];
  aim: PaneAim | null;
  /** Saved splits are back, so what is open may be saved over them. */
  splitsRestored: boolean;
}

type TabNaming =
  /** After its host, numbered when the host has several of one type. */
  | { by: "host"; name: string; label?: string; custom?: string }
  /** A tab that opens fresh every time, numbered by type. */
  | { by: "type"; title: string; label?: string }
  | { by: "title"; title: string };

export type TabsAction =
  | {
      type: "open";
      tab: Omit<Tab, "label">;
      naming: TabNaming;
      now: number;
      /** Only adds it, for a caller that arranges the tabs itself. */
      background?: boolean;
    }
  | { type: "show"; id: string; now: number }
  | { type: "activate"; id: string }
  | { type: "close"; id: string; home: Tab }
  | { type: "rename"; id: string; label: string }
  | { type: "patch"; id: string; patch: Pick<Tab, "host" | "data"> }
  | { type: "group"; id: string; group: string | null }
  | { type: "move"; order: string[] }
  | { type: "syncHosts"; hosts: Host[] }
  | { type: "restore"; tabs: Tab[]; front?: string }
  | { type: "restoreSplits"; saved: unknown[] }
  | {
      type: "arrange";
      payload: WorkspacePayload;
      tabIdBySlot: ReadonlyMap<string, string>;
    }
  | { type: "aim"; aim: PaneAim | null }
  | { type: "splitAdd"; split: SplitTab; background?: boolean }
  | {
      type: "splitEdit";
      splitTabId: string;
      edit: (state: SplitState) => SplitState | null;
    }
  | { type: "place"; splitTabId: string; paneId: string; tabId: string }
  | { type: "unsplit"; splitTabId: string }
  | { type: "closePane"; splitTabId: string; paneId: string };

export function initialTabs(home: Tab): TabsModel {
  return {
    tabs: [home],
    activeId: home.id,
    recent: [home.id],
    aim: null,
    splitsRestored: false,
  };
}

const NUMBER = / \((\d+)\)$/;

/** The label without its "(2)". */
function bareLabel(label: string): string {
  return label.replace(NUMBER, "");
}

/** A tab named after its host follows a rename. A name the user gave stays. */
function renamedLabel(tab: Tab, host: Host): string {
  const number = NUMBER.exec(tab.label)?.[0] ?? "";
  const named = tab.label.slice(0, tab.label.length - number.length);
  return !tab.customLabel && named === tab.host?.name
    ? host.name + number
    : tab.label;
}

/** "name (2)" with the lowest number from `from` none of `tabs` has. */
function numbered(name: string, tabs: Tab[], from: number): string {
  const taken = new Set(tabs.map((tab) => tab.label));
  let n = from;
  while (taken.has(`${name} (${n})`)) n += 1;
  return `${name} (${n})`;
}

function addHostTab(
  tabs: Tab[],
  tab: Omit<Tab, "label">,
  naming: Extract<TabNaming, { by: "host" }>,
): Tab[] {
  const { name, custom } = naming;
  if (custom) return [...tabs, { ...tab, label: custom, customLabel: custom }];
  const same = tabs.filter(
    (t) => t.type === tab.type && bareLabel(t.label) === name,
  );
  // The first one gets its "(1)" once there is a second.
  const lone =
    same.length === 1 && !NUMBER.test(same[0].label) ? same[0].id : null;
  const next = lone
    ? tabs.map((t) => (t.id === lone ? { ...t, label: `${name} (1)` } : t))
    : tabs;
  const label =
    naming.label ??
    (same.length === 0 ? name : numbered(name, same, lone ? 2 : 1));
  return [...next, { ...tab, label }];
}

function addTab(
  tabs: Tab[],
  tab: Omit<Tab, "label">,
  naming: TabNaming,
): Tab[] {
  if (naming.by === "host") return addHostTab(tabs, tab, naming);
  if (naming.by === "title")
    return [...tabs, { ...tab, label: naming.title } as Tab];
  const same = tabs.filter((t) => t.type === tab.type);
  const label =
    naming.label ??
    (same.length === 0 ? naming.title : numbered(naming.title, same, 2));
  return [...tabs, { ...tab, label }];
}

function aimedPane(tabs: Tab[], aim: PaneAim | null, now: number) {
  if (!aim || now >= aim.until) return null;
  const split = tabs.find((tab) => tab.id === aim.splitTabId);
  return isSplitTab(split) && findPane(split.split, aim.paneId) ? aim : null;
}

function emptyFocusedPane(model: TabsModel) {
  const active = model.tabs.find((tab) => tab.id === model.activeId);
  if (!isSplitTab(active)) return null;
  const pane = findPane(active.split, active.split.focusedPaneId);
  return pane && pane.tabId === null
    ? { splitTabId: active.id, paneId: pane.id }
    : null;
}

/**
 * Brings an opened tab to the front. It fills the pane the user picked, else
 * the focused pane of the split in front when that is empty.
 */
function show(model: TabsModel, id: string, now: number): TabsModel {
  const front = { ...model, aim: null, activeId: id };
  if (id === HOME_ID) return front;
  const tab = model.tabs.find((t) => t.id === id);
  let target: { splitTabId: string; paneId: string } | null = aimedPane(
    model.tabs,
    model.aim,
    now,
  );
  if (!target) {
    // A session that already sits in a split is shown there.
    if (tab?.parentSplitTabId) return front;
    target = emptyFocusedPane(model);
  }
  if (!target || !canJoinSplit(tab)) return front;
  return {
    ...front,
    tabs: placeTabInPane(model.tabs, target.splitTabId, target.paneId, id),
    activeId: target.splitTabId,
  };
}

function open(
  model: TabsModel,
  action: Extract<TabsAction, { type: "open" }>,
): TabsModel {
  const { tab, naming, now, background } = action;
  const existing = model.tabs.find((t) => t.id === tab.id);
  let tabs: Tab[];
  if (!existing) {
    tabs = addTab(model.tabs, tab, naming);
  } else if (tab.host || tab.data !== undefined) {
    // Going back to a page with a host or data passes it on.
    tabs = model.tabs.map((t) =>
      t.id === tab.id
        ? {
            ...t,
            ...(tab.host ? { host: tab.host } : {}),
            ...(tab.data !== undefined ? { data: tab.data } : {}),
          }
        : t,
    );
  } else {
    tabs = model.tabs;
  }
  const next = { ...model, tabs };
  return background ? next : show(next, tab.id, now);
}

function unsplit(model: TabsModel, splitTabId: string): TabsModel {
  const split = model.tabs.find((tab) => tab.id === splitTabId);
  if (!isSplitTab(split)) return model;
  const inPane =
    findPane(split.split, split.split.focusedPaneId)?.tabId ??
    listPanes(split.split.root).find((pane) => pane.tabId)?.tabId;
  let activeId = model.activeId;
  if (activeId === splitTabId) {
    const other = topLevelTabs(model.tabs)
      .filter((tab) => tab.id !== splitTabId)
      .at(-1);
    activeId = inPane ?? other?.id ?? HOME_ID;
  }
  return { ...model, tabs: closeSplitTab(model.tabs, splitTabId), activeId };
}

/** The tabs a tab bar shows: everything not sitting inside a split. */
export function topLevelTabs(tabs: Tab[]): Tab[] {
  return tabs.filter((tab) => !tab.parentSplitTabId);
}

/** The open tab that was in front most lately, leaving `except` out. */
export function recentTab(
  model: TabsModel,
  except: string,
): string | undefined {
  const ids = new Set(topLevelTabs(model.tabs).map((tab) => tab.id));
  ids.delete(except);
  return [...model.recent].reverse().find((id) => ids.has(id));
}

/** The tab the user is working in: the focused pane's inside a split. */
export function workingTabId(model: TabsModel): string | null {
  const active = model.tabs.find((tab) => tab.id === model.activeId);
  if (!isSplitTab(active)) return model.activeId || null;
  return findPane(active.split, active.split.focusedPaneId)?.tabId ?? null;
}

function close(model: TabsModel, id: string, home: Tab): TabsModel {
  const tab = model.tabs.find((t) => t.id === id);
  if (!tab) return model;
  if (isSplitTab(tab)) return unsplit(model, id);
  // Back to the tab used before this one, like closing a browser tab.
  const activeId =
    model.activeId === id
      ? (recentTab(model, id) ??
        topLevelTabs(model.tabs)
          .filter((t) => t.id !== id)
          .at(-1)?.id ??
        home.id)
      : model.activeId;
  // A pane that held the tab stays, empty and focused, ready for the next one.
  const left = removeTab(model.tabs, id);
  return { ...model, tabs: left.length ? left : [home], activeId };
}

/** Puts the top level tabs in this order. One opened meanwhile goes last. */
function move(model: TabsModel, order: string[]): TabsModel {
  const top = new Map(topLevelTabs(model.tabs).map((t) => [t.id, t]));
  const listed = order.flatMap((id) => top.get(id) ?? []);
  const placed = new Set(listed.map((tab) => tab.id));
  const tabs = [
    ...clusterGroups([
      ...listed,
      ...[...top.values()].filter((tab) => !placed.has(tab.id)),
    ]),
    ...model.tabs.filter((tab) => tab.parentSplitTabId),
  ];
  return tabs.every((tab, i) => tab === model.tabs[i])
    ? model
    : { ...model, tabs };
}

function setGroup(
  model: TabsModel,
  id: string,
  group: string | null,
): TabsModel {
  const tabs = model.tabs.map((tab) =>
    tab.id === id ? { ...tab, group: group ?? undefined } : tab,
  );
  return { ...model, tabs: clusterGroups(tabs) };
}

function syncHosts(model: TabsModel, hosts: Host[]): TabsModel {
  const byId = new Map(hosts.map((host) => [host.id, host]));
  let changed = false;
  const tabs = model.tabs.map((tab) => {
    const fresh = tab.host ? byId.get(tab.host.id) : undefined;
    // A reload hands back new objects. Only replace hosts that changed, so
    // untouched tabs keep their identity and skip a render.
    if (!fresh || fresh === tab.host) return tab;
    if (JSON.stringify(fresh) === JSON.stringify(tab.host)) return tab;
    changed = true;
    return { ...tab, host: fresh, label: renamedLabel(tab, fresh) };
  });
  return changed ? { ...model, tabs } : model;
}

function restore(
  model: TabsModel,
  restored: Tab[],
  front: string = restored[0]?.id,
): TabsModel {
  if (restored.length === 0) return model;
  const open = new Set(model.tabs.map((tab) => tab.id));
  const added = restored.filter((tab) => !open.has(tab.id));
  return {
    ...model,
    tabs: added.length ? [...model.tabs, ...added] : model.tabs,
    activeId: front,
  };
}

function closePane(
  model: TabsModel,
  splitTabId: string,
  paneId: string,
): TabsModel {
  const split = model.tabs.find((tab) => tab.id === splitTabId);
  if (!isSplitTab(split)) return model;
  if (listPanes(split.split.root).length <= 1)
    return unsplit(model, splitTabId);
  return withTabs(
    model,
    updateSplit(model.tabs, splitTabId, (state) => removePane(state, paneId)),
  );
}

function withTabs(model: TabsModel, tabs: Tab[]): TabsModel {
  return tabs === model.tabs ? model : { ...model, tabs };
}

function apply(model: TabsModel, action: TabsAction): TabsModel {
  switch (action.type) {
    case "open":
      return open(model, action);
    case "show":
      return show(model, action.id, action.now);
    case "activate":
      return action.id === model.activeId ||
        !model.tabs.some((tab) => tab.id === action.id)
        ? model
        : { ...model, activeId: action.id };
    case "close":
      return close(model, action.id, action.home);
    case "rename":
      return withTabs(
        model,
        model.tabs.map((tab) =>
          tab.id === action.id
            ? { ...tab, customLabel: action.label, label: action.label }
            : tab,
        ),
      );
    case "patch":
      return withTabs(
        model,
        model.tabs.map((tab) =>
          tab.id === action.id ? { ...tab, ...action.patch } : tab,
        ),
      );
    case "group":
      return setGroup(model, action.id, action.group);
    case "move":
      return move(model, action.order);
    case "syncHosts":
      return syncHosts(model, action.hosts);
    case "restore":
      return restore(model, action.tabs, action.front);
    case "restoreSplits":
      return {
        ...model,
        tabs: restoreSplitTabs(action.saved, model.tabs),
        splitsRestored: true,
      };
    case "arrange":
      return {
        ...model,
        tabs: arrangeOpened(model.tabs, action.payload, action.tabIdBySlot),
      };
    case "aim":
      return { ...model, aim: action.aim };
    case "splitAdd":
      return {
        ...model,
        tabs: addSplitTab(model.tabs, action.split),
        activeId: action.background ? model.activeId : action.split.id,
      };
    case "splitEdit":
      return withTabs(
        model,
        updateSplit(model.tabs, action.splitTabId, action.edit),
      );
    case "place":
      return {
        ...model,
        tabs: placeTabInPane(
          model.tabs,
          action.splitTabId,
          action.paneId,
          action.tabId,
        ),
        activeId: action.splitTabId,
      };
    case "unsplit":
      return unsplit(model, action.splitTabId);
    case "closePane":
      return closePane(model, action.splitTabId, action.paneId);
  }
}

/**
 * Keeps what is true after every change: the tab in front exists, and it is
 * never one that sits inside a split (its split is shown, on that pane).
 */
function settle(before: TabsModel, after: TabsModel): TabsModel {
  if (after === before) return before;
  let { tabs, activeId } = after;
  let active = tabs.find((tab) => tab.id === activeId);
  if (!active) {
    active = topLevelTabs(tabs).at(-1);
    activeId = active?.id ?? HOME_ID;
  }
  const parent = active?.parentSplitTabId
    ? splitTabOf(tabs, active.id)
    : undefined;
  const pane = parent && findPaneByTab(parent.split, activeId);
  if (parent && pane) {
    tabs = updateSplit(tabs, parent.id, (state) => focusPane(state, pane.id));
    activeId = parent.id;
  }
  let { recent } = after;
  if (activeId !== before.activeId || tabs !== before.tabs) {
    const open = new Set(tabs.map((tab) => tab.id));
    recent = [
      ...recent.filter((id) => id !== activeId && open.has(id)),
      activeId,
    ];
  }
  return { ...after, tabs, activeId, recent };
}

export function tabsReducer(model: TabsModel, action: TabsAction): TabsModel {
  return settle(model, apply(model, action));
}

/**
 * Holds the model outside React, so code that runs after a change in the same
 * click reads the new tabs and not the ones of the last render.
 */
export function createTabsStore(initial: TabsModel) {
  let model = initial;
  const listeners = createListeners();
  return {
    get: () => model,
    subscribe: listeners.subscribe,
    dispatch(action: TabsAction): void {
      const next = tabsReducer(model, action);
      if (next === model) return;
      model = next;
      listeners.emit();
    },
  };
}

export type TabsStore = ReturnType<typeof createTabsStore>;

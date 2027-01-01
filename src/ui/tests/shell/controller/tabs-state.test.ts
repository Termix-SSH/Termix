import { describe, expect, it, vi } from "vitest";
import type { Host, Tab, TabType } from "@/types/ui-types";
import {
  createTabsStore,
  dashboardTab,
  initialTabs,
  recentTab,
  tabsReducer,
  workingTabId,
  type TabsAction,
  type TabsModel,
} from "@/shell/controller/tabs-state";
import {
  isSplitTab,
  makeSplitTab,
  serializeSplitTabs,
  type SplitTab,
} from "@/shell/split/split-tabs";
import {
  createPane,
  createSplitNode,
  createSplitState,
  listPanes,
} from "@/shell/split/split-tree";

const web = { id: "1", name: "web" } as Host;
const home = dashboardTab("Home");

function run(model: TabsModel, ...actions: TabsAction[]): TabsModel {
  return actions.reduce(tabsReducer, model);
}

function open(id: string, host?: Host, type = "terminal"): TabsAction {
  return {
    type: "open",
    tab: {
      id,
      instanceId: `i-${id}`,
      type: type as TabType,
      host,
      openedAt: 0,
    },
    naming: host ? { by: "host", name: host.name } : { by: "title", title: id },
    now: 1000,
  };
}

const close = (id: string): TabsAction => ({ type: "close", id, home });
const activate = (id: string): TabsAction => ({ type: "activate", id });

const start = () => initialTabs(home);
const ids = (model: TabsModel) => model.tabs.map((tab) => tab.id);
const labels = (model: TabsModel) => model.tabs.slice(1).map((t) => t.label);

/** A split of `left` and an empty pane, in front. */
function split(left: string | null, id = "s1"): SplitTab {
  const first = createPane(left);
  const second = createPane();
  const root = createSplitNode("row", [first, second]);
  return makeSplitTab(id, "Split 1", createSplitState(root, second.id), 0);
}

function splitOf(model: TabsModel, id = "split-s1"): SplitTab {
  const tab = model.tabs.find((t) => t.id === id);
  if (!isSplitTab(tab)) throw new Error("no split");
  return tab;
}

const paneTabs = (model: TabsModel) =>
  listPanes(splitOf(model).split.root).map((pane) => pane.tabId);

describe("open", () => {
  it("adds the tab and brings it to the front", () => {
    const model = run(start(), open("a", web));
    expect(ids(model)).toEqual(["dashboard", "a"]);
    expect(model.activeId).toBe("a");
  });

  it("numbers tabs of one host once there is a second", () => {
    const model = run(start(), open("a", web), open("b", web));
    expect(labels(model)).toEqual(["web (1)", "web (2)"]);
  });

  it("never gives two tabs the same number", () => {
    const model = run(
      start(),
      open("a", web),
      open("b", web),
      close("a"),
      open("c", web),
    );
    expect(labels(model)).toEqual(["web (2)", "web (1)"]);
  });

  it("goes back to an open page and passes new data to it", () => {
    const again: TabsAction = {
      type: "open",
      tab: {
        id: "settings",
        instanceId: "settings",
        type: "settings",
        openedAt: 0,
        data: { section: "about" },
      },
      naming: { by: "title", title: "Settings" },
      now: 1000,
    };
    const model = run(
      start(),
      open("settings", undefined, "settings"),
      open("b"),
      again,
    );
    expect(model.tabs).toHaveLength(3);
    expect(model.activeId).toBe("settings");
    expect(model.tabs[1].data).toEqual({ section: "about" });
  });

  it("leaves the front tab alone when opening in the background", () => {
    const model = run(start(), {
      ...(open("a", web) as Extract<TabsAction, { type: "open" }>),
      background: true,
    });
    expect(ids(model)).toEqual(["dashboard", "a"]);
    expect(model.activeId).toBe("dashboard");
  });
});

describe("activate", () => {
  it("ignores a tab that is not open", () => {
    const model = run(start(), open("a"));
    expect(tabsReducer(model, activate("gone"))).toBe(model);
  });

  it("shows the split when the tab sits in one", () => {
    const model = run(
      start(),
      open("a"),
      { type: "splitAdd", split: split("a") },
      activate("dashboard"),
      activate("a"),
    );
    expect(model.activeId).toBe("split-s1");
    expect(workingTabId(model)).toBe("a");
  });
});

describe("close", () => {
  it("goes back to the tab used before", () => {
    const model = run(
      start(),
      open("a"),
      open("b"),
      open("c"),
      activate("a"),
      activate("c"),
      close("c"),
    );
    expect(model.activeId).toBe("a");
  });

  it("skips tabs that are gone when picking the one used before", () => {
    const model = run(
      start(),
      open("a"),
      open("b"),
      open("c"),
      close("b"),
      close("c"),
    );
    expect(model.activeId).toBe("a");
    expect(recentTab(model, "a")).toBe("dashboard");
  });

  it("keeps the front tab when another one closes", () => {
    const model = run(start(), open("a"), open("b"), close("a"));
    expect(model.activeId).toBe("b");
  });

  it("puts the home tab back when nothing is left", () => {
    const model = run(start(), open("a"), close("dashboard"), close("a"));
    expect(ids(model)).toEqual(["dashboard"]);
    expect(model.activeId).toBe("dashboard");
  });

  it("does nothing for a tab closed twice", () => {
    const model = run(start(), open("a"), close("a"));
    expect(tabsReducer(model, close("a"))).toBe(model);
  });

  it("leaves an empty focused pane behind, which the next tab fills", () => {
    const closed = run(
      start(),
      open("a"),
      { type: "splitAdd", split: split("a") },
      close("a"),
    );
    expect(closed.activeId).toBe("split-s1");
    expect(paneTabs(closed)).toEqual([null, null]);
    const filled = run(closed, open("b"));
    expect(filled.activeId).toBe("split-s1");
    expect(paneTabs(filled)).toEqual(["b", null]);
  });

  it("closing a split puts its tabs back and focuses the one in use", () => {
    const model = run(
      start(),
      open("a"),
      { type: "splitAdd", split: split("a") },
      activate("a"),
      close("split-s1"),
    );
    expect(ids(model)).toEqual(["dashboard", "a"]);
    expect(model.activeId).toBe("a");
    expect(model.tabs[1].parentSplitTabId).toBeUndefined();
  });
});

describe("move and group", () => {
  const three = () => run(start(), open("a"), open("b"), open("c"));

  it("puts the tabs in the given order", () => {
    const order = ["dashboard", "c", "a", "b"];
    const model = tabsReducer(three(), { type: "move", order });
    expect(ids(model)).toEqual(order);
  });

  it("keeps a tab that opened while the drag was going on", () => {
    const order = ["dashboard", "b", "a"];
    const model = tabsReducer(three(), { type: "move", order });
    expect(ids(model)).toEqual(["dashboard", "b", "a", "c"]);
  });

  it("drops a tab that closed while the drag was going on", () => {
    const order = ["dashboard", "c", "b", "a"];
    const model = run(three(), close("b"), { type: "move", order });
    expect(ids(model)).toEqual(["dashboard", "c", "a"]);
  });

  it("keeps a group's tabs side by side", () => {
    const model = run(
      three(),
      { type: "group", id: "a", group: "ops" },
      { type: "group", id: "c", group: "ops" },
    );
    expect(ids(model)).toEqual(["dashboard", "a", "c", "b"]);
    const out = run(model, { type: "group", id: "c", group: null });
    expect(out.tabs.find((tab) => tab.id === "c")?.group).toBeUndefined();
  });
});

describe("split", () => {
  it("hides a tab placed in a pane and shows the split", () => {
    const added = run(start(), open("a"), open("b"), activate("a"), {
      type: "splitAdd",
      split: split("a"),
    });
    const pane = listPanes(splitOf(added).split.root)[1];
    const model = tabsReducer(added, {
      type: "place",
      splitTabId: "split-s1",
      paneId: pane.id,
      tabId: "b",
    });
    expect(paneTabs(model)).toEqual(["a", "b"]);
    expect(model.tabs.find((tab) => tab.id === "b")?.parentSplitTabId).toBe(
      "split-s1",
    );
  });

  it("fills the pane the user aimed at, until the aim runs out", () => {
    const added = run(start(), open("a"), {
      type: "splitAdd",
      split: split("a"),
    });
    const [first] = listPanes(splitOf(added).split.root);
    const aim = { splitTabId: "split-s1", paneId: first.id, until: 2000 };
    const hit = run(added, { type: "aim", aim }, open("b"));
    expect(paneTabs(hit)).toEqual(["b", null]);
    // Too late: the empty focused pane takes it instead.
    const late = run(added, { type: "aim", aim: { ...aim, until: 500 } });
    expect(paneTabs(run(late, open("b")))).toEqual(["a", "b"]);
  });

  it("forgets the aim when its pane is closed first", () => {
    const added = run(start(), open("a"), {
      type: "splitAdd",
      split: split("a"),
    });
    const [first] = listPanes(splitOf(added).split.root);
    const model = run(
      added,
      {
        type: "aim",
        aim: { splitTabId: "split-s1", paneId: first.id, until: 2000 },
      },
      { type: "unsplit", splitTabId: "split-s1" },
      open("b"),
    );
    expect(model.activeId).toBe("b");
  });

  it("removes a pane, and the whole split with the last one", () => {
    const added = run(start(), open("a"), {
      type: "splitAdd",
      split: split("a"),
    });
    const [first, second] = listPanes(splitOf(added).split.root);
    const one = run(added, {
      type: "closePane",
      splitTabId: "split-s1",
      paneId: second.id,
    });
    expect(paneTabs(one)).toEqual(["a"]);
    const none = run(one, {
      type: "closePane",
      splitTabId: "split-s1",
      paneId: first.id,
    });
    expect(ids(none)).toEqual(["dashboard", "a"]);
    expect(none.activeId).toBe("a");
  });
});

describe("restore", () => {
  const saved = (id: string): Tab => ({
    id,
    instanceId: `i-${id}`,
    type: "terminal",
    label: id,
    openedAt: 0,
  });

  it("adds the saved tabs and shows the first", () => {
    const model = tabsReducer(start(), {
      type: "restore",
      tabs: [saved("a"), saved("b")],
    });
    expect(ids(model)).toEqual(["dashboard", "a", "b"]);
    expect(model.activeId).toBe("a");
  });

  it("shows the tab that was in front, also one inside a split", () => {
    const model = tabsReducer(start(), {
      type: "restore",
      tabs: [saved("a"), saved("b")],
      front: "b",
    });
    expect(model.activeId).toBe("b");

    const stored = serializeSplitTabs(
      run(start(), open("b"), { type: "splitAdd", split: split("b") }).tabs,
    );
    const shown = tabsReducer(model, { type: "restoreSplits", saved: stored });
    expect(shown.activeId).toBe("split-s1");
  });

  it("keeps a tab opened before the restore came back", () => {
    const model = run(start(), open("early"), {
      type: "restore",
      tabs: [saved("a")],
    });
    expect(ids(model)).toEqual(["dashboard", "early", "a"]);
  });

  it("rebuilds saved splits and only then allows saving over them", () => {
    const before = run(start(), open("a"), {
      type: "splitAdd",
      split: split("a"),
    });
    const stored = serializeSplitTabs(before.tabs);
    const restored = run(start(), { type: "restore", tabs: [saved("a")] });
    expect(restored.splitsRestored).toBe(false);
    const model = tabsReducer(restored, {
      type: "restoreSplits",
      saved: stored,
    });
    expect(model.splitsRestored).toBe(true);
    expect(paneTabs(model)).toEqual(["a", null]);
    // The tab in front sits in the split now, so the split is shown.
    expect(model.activeId).toBe("split-s1");
  });
});

describe("syncHosts", () => {
  it("renames tabs named after the host and keeps typed names", () => {
    const model = run(
      start(),
      open("a", web),
      open("b", web),
      { type: "rename", id: "b", label: "mine" },
      { type: "syncHosts", hosts: [{ ...web, name: "api" }] },
    );
    expect(labels(model)).toEqual(["api (1)", "mine"]);
  });

  it("changes nothing when the hosts are the same", () => {
    const model = run(start(), open("a", web));
    const again: TabsAction = { type: "syncHosts", hosts: [{ ...web }] };
    expect(tabsReducer(model, again)).toBe(model);
  });
});

describe("createTabsStore", () => {
  it("has the change at once and only tells listeners about changes", () => {
    const store = createTabsStore(start());
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch(open("a"));
    expect(store.get().activeId).toBe("a");
    store.dispatch(activate("a"));
    store.dispatch(close("gone"));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

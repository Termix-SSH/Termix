import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  getUserInfo: vi.fn(async () => ({ is_admin: true })),
  getUserPreferences: vi.fn(async () => ({ reopenTabsOnLogin: false })),
  saveUserPreferences: vi.fn(async () => {}),
  getSSHHosts: vi.fn(async () => [] as unknown[]),
  getSSHFolders: vi.fn(async () => []),
  getOpenTabs: vi.fn(async () => []),
  getActiveSessions: vi.fn(async () => []),
  addOpenTab: vi.fn(async () => {}),
  deleteOpenTab: vi.fn(async () => {}),
  patchOpenTab: vi.fn(async () => {}),
  createSSHHost: vi.fn(async () => ({})),
}));
vi.mock("@/api/auth-api", () => api);
vi.mock("@/api/open-tabs-api", () => api);
vi.mock("@/api/ssh-host-management-api", () => api);
vi.mock("@/api/credentials-api", () => api);

const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }),
);
vi.mock("sonner", () => ({ toast }));

import { ShellControllerProvider } from "@/shell/controller/ShellControllerProvider";
import { useShellController } from "@/shell/controller/shell-context";
import type { ShellController } from "@/shell/controller/types";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import { resetShellBridge } from "@/registry/shell-bridge";
import { markPluginsSettled, resetPluginStore } from "@/registry/plugin-store";
import { usePaletteEntries } from "@/registry/palette-registry";
import { isSplitTab, type SplitTab } from "@/shell/split/split-tabs";
import { listPanes, MAX_PANES } from "@/shell/split/split-tree";
import { openInSplit } from "@/shell/split/split-targets";
import {
  beginSplitDrag,
  endSplitDrag,
  setSplitDropHitTest,
  type SplitDropHover,
} from "@/shell/split/split-drag";

let shell: ShellController | null = null;
let palette: ReturnType<typeof usePaletteEntries> = [];
function Capture() {
  shell = useShellController();
  palette = usePaletteEntries();
  return null;
}

function mount() {
  return render(
    <ShellControllerProvider username="ada" onLogout={() => {}}>
      <Capture />
    </ShellControllerProvider>,
  );
}

async function ready() {
  markPluginsSettled();
  mount();
  await waitFor(() => expect(shell?.tabs.ready).toBe(true));
}

function openNotes(): string {
  let id = "";
  act(() => {
    id = shell!.tabs.openMultiInstance("notes");
  });
  return id;
}

function activeSplit(): SplitTab {
  const tab = shell!.tabs.active;
  if (!isSplitTab(tab)) throw Error("active tab is not a split");
  return tab;
}

function panes(split = activeSplit()) {
  return listPanes(split.split.root);
}

function splitOf(id: string): SplitTab {
  const tab = shell!.tabs.list.find((t) => t.id === id);
  if (!isSplitTab(tab)) throw Error("not a split");
  return tab;
}

function runPalette(id: string) {
  const entry = palette.find((e) => e.id === id);
  if (!entry) throw Error(`no palette entry ${id}`);
  act(() => entry.run(shell!.callbacks));
}

let undoHitTest: (() => void) | null = null;
function drop(
  source: Parameters<typeof beginSplitDrag>[0],
  hover: Omit<SplitDropHover, "rect">,
) {
  undoHitTest?.();
  undoHitTest = setSplitDropHitTest(() => ({
    ...hover,
    rect: { left: 0, top: 0, width: 10, height: 10 },
  }));
  act(() => {
    beginSplitDrag(source, 1, 1);
    endSplitDrag(true);
  });
}

beforeEach(() => {
  localStorage.clear();
  shell = null;
  palette = [];
  toast.error.mockClear();
  registerTabType({
    id: "notes",
    titleKey: "nav.notes",
    component: () => null,
    hostless: true,
    multiInstance: true,
  });
  registerTabType({
    id: "guest",
    component: () => null,
    requiresHost: true,
    multiInstance: true,
  });
  registerTabType({
    id: "shared",
    component: () => null,
    hostless: true,
    multiInstance: true,
    persistent: false,
  });
});

afterEach(() => {
  undoHitTest?.();
  undoHitTest = null;
  cleanup();
  resetTabTypes();
  resetShellBridge();
  resetPluginStore();
  document.body.innerHTML = "";
});

describe("useSplit actions", () => {
  it("splits a tab, grows it, and sends tabs back on unsplit", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const split = activeSplit();
    expect(shell!.split.active?.id).toBe(split.id);
    expect(panes().map((p) => p.tabId)).toEqual([first, null]);
    expect(shell!.tabs.topLevel.some((t) => t.id === first)).toBe(false);
    expect(shell!.split.summaries).toHaveLength(1);

    // Splitting the tab inside the split grows that split at its pane.
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: first,
        edge: "bottom",
      }),
    );
    expect(panes()).toHaveLength(3);

    // Splitting the split itself grows it at the focused pane.
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: split.id,
        edge: "right",
      }),
    );
    expect(panes()).toHaveLength(4);
    act(() =>
      shell!.split.handleAction({ kind: "splitActive", edge: "bottom" }),
    );
    expect(panes()).toHaveLength(5);

    act(() =>
      shell!.split.handleAction({ kind: "unsplit", splitTabId: split.id }),
    );
    expect(shell!.tabs.list.some((t) => t.id === split.id)).toBe(false);
    expect(shell!.tabs.activeId).toBe(first);
    expect(shell!.tabs.topLevel.some((t) => t.id === first)).toBe(true);
  });

  it("ignores a split of a missing tab and unsplit of a plain tab", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: "nope",
        edge: "right",
      }),
    );
    act(() =>
      shell!.split.handleAction({ kind: "unsplit", splitTabId: first }),
    );
    expect(shell!.tabs.activeId).toBe(first);
    expect(shell!.split.active).toBeNull();
  });

  it("starts an empty split from the dashboard", async () => {
    await ready();
    act(() =>
      shell!.split.handleAction({ kind: "splitActive", edge: "right" }),
    );
    expect(panes().map((p) => p.tabId)).toEqual([null, null]);
    expect(shell!.split.emptyPane.freeTabs).toEqual([]);
  });

  it("adds panes and tabs to an existing split", async () => {
    await ready();
    const first = openNotes();
    const second = openNotes();
    const third = openNotes();
    act(() => shell!.tabs.setActive(first));
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const split = activeSplit();
    const empty = panes().find((p) => !p.tabId)!;
    act(() => shell!.tabs.setActive(second));
    act(() =>
      shell!.split.handleAction({
        kind: "addToPane",
        tabId: second,
        splitTabId: split.id,
        paneId: empty.id,
      }),
    );
    expect(shell!.tabs.activeId).toBe(split.id);
    expect(panes().map((p) => p.tabId)).toEqual([first, second]);

    act(() =>
      shell!.split.handleAction({
        kind: "addPane",
        tabId: third,
        splitTabId: split.id,
        edge: "bottom",
      }),
    );
    expect(panes().map((p) => p.tabId)).toContain(third);
    expect(shell!.split.paneIdByTabId.get(third)).toBeDefined();
  });

  it("warns when a split is full", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const split = activeSplit();
    while (panes().length < MAX_PANES) {
      act(() =>
        shell!.split.handleAction({ kind: "splitActive", edge: "right" }),
      );
    }
    expect(shell!.split.activeFull).toBe(true);
    act(() =>
      shell!.split.handleAction({ kind: "splitActive", edge: "right" }),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    const extra = openNotes();
    act(() =>
      shell!.split.handleAction({
        kind: "addPane",
        tabId: extra,
        splitTabId: split.id,
        edge: "right",
      }),
    );
    expect(toast.error).toHaveBeenCalledTimes(2);
    act(() =>
      shell!.split.viewActions(split.id).splitPane(panes()[0].id, "right"),
    );
    expect(toast.error).toHaveBeenCalledTimes(3);
    act(() => openInSplit({ kind: "newPane", splitTabId: split.id }, () => {}));
    expect(toast.error).toHaveBeenCalledTimes(4);
    expect(panes()).toHaveLength(MAX_PANES);
  });

  it("applies layout presets to a tab or a split", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "preset", presetId: "grid-4" }),
    );
    expect(panes()).toHaveLength(4);
    expect(panes()[0].tabId).toBe(first);
    act(() =>
      shell!.split.handleAction({ kind: "preset", presetId: "rows-2" }),
    );
    expect(panes().length).toBeGreaterThanOrEqual(2);
    act(() => shell!.tabs.setActive("dashboard"));
    act(() =>
      shell!.split.handleAction({ kind: "preset", presetId: "columns-2" }),
    );
    expect(panes().every((p) => !p.tabId)).toBe(true);
  });
});

describe("useSplit view actions", () => {
  it("drives focus, sizes, zoom, swap and pane contents", async () => {
    await ready();
    const first = openNotes();
    const second = openNotes();
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: second,
        edge: "right",
      }),
    );
    const id = activeSplit().id;
    const view = () => shell!.split.viewActions(id);
    const [left, right] = panes();

    act(() => view().focusPane(left.id));
    expect(shell!.split.focusedPaneId).toBe(left.id);

    act(() => view().showInPane(right.id, first));
    expect(panes().map((p) => p.tabId)).toEqual([second, first]);
    act(() => view().showInPane(right.id, null));
    expect(panes()[1].tabId).toBeNull();
    act(() => view().showInPane(right.id, first));

    act(() => view().swapPanes(left.id, right.id));
    expect(panes().map((p) => p.tabId)).toEqual([first, second]);

    const rootId = activeSplit().split.root.id;
    act(() => view().resize(rootId, [30, 70]));
    act(() => view().equalize(rootId));

    act(() => view().toggleZoom(left.id));
    expect(activeSplit().split.zoomedPaneId).toBe(left.id);
    act(() => view().toggleZoom(left.id));
    expect(activeSplit().split.zoomedPaneId).toBeFalsy();

    expect(typeof view().resizeEnd()).toBe("number");

    act(() => view().splitPane(left.id, "bottom"));
    expect(panes()).toHaveLength(3);
    const added = panes().find((p) => !p.tabId)!;
    act(() => view().closePane(added.id));
    expect(panes()).toHaveLength(2);

    act(() => view().moveToTab(panes()[0].id));
    expect(panes()).toHaveLength(1);
    // The last pane closing ends the split.
    act(() => view().closePane(panes()[0].id));
    expect(shell!.tabs.list.some((t) => t.id === id)).toBe(false);
  });

  it("closes a session from its pane", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const id = activeSplit().id;
    await act(async () => {
      await shell!.split.viewActions(id).closeSession(first);
    });
    expect(shell!.tabs.list.some((t) => t.id === first)).toBe(false);
  });

  it("fills an empty pane from the picker", async () => {
    await ready();
    const first = openNotes();
    const second = openNotes();
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: second,
        edge: "right",
      }),
    );
    const id = activeSplit().id;
    const empty = panes().find((p) => !p.tabId)!;
    const picker = shell!.split.emptyPane;
    expect(picker.freeTabs.map((t) => t.id)).toEqual([first]);
    // "guest" needs a host and "shared" opens from a link.
    expect(picker.newTabOptions).toEqual([
      expect.objectContaining({ type: "notes", label: expect.any(String) }),
    ]);
    act(() => picker.pickTab(id, empty.id, first));
    expect(panes().map((p) => p.tabId)).toEqual([second, first]);

    act(() => shell!.split.viewActions(id).splitPane(panes()[1].id, "right"));
    const fresh = panes().find((p) => !p.tabId)!;
    act(() => shell!.split.emptyPane.openType(id, fresh.id, "notes"));
    await waitFor(() => expect(panes().every((p) => p.tabId)).toBe(true));

    act(() => shell!.split.emptyPane.closePane(id, panes()[2].id));
    expect(panes()).toHaveLength(2);
  });

  it("runs a host action for an empty pane", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const id = activeSplit().id;
    const empty = panes().find((p) => !p.tabId)!;
    const host = { id: 3, name: "web" } as never;
    const run = vi.fn();
    act(() =>
      shell!.split.emptyPane.pickHost(id, empty.id, host, {
        action: { id: "x", items: () => [{ id: "one", run }] },
        item: { id: "one" },
      } as never),
    );
    expect(run).toHaveBeenCalledWith(host, expect.any(Object));
    const shellArg = run.mock.calls[0][1];
    const openTab = vi.spyOn(shell!.callbacks, "openTab");
    shellArg.openTab(host, "notes", { label: "x" });
    expect(openTab).toHaveBeenCalledWith(host, "notes", {
      label: "x",
      forceNewTab: true,
    });
  });
});

describe("useSplit open in split and drops", () => {
  it("aims the next tab at a pane, a new pane or a new split", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      openInSplit({ kind: "newSplit" }, () => {
        shell!.tabs.openMultiInstance("notes");
      }),
    );
    await waitFor(() => expect(panes().every((p) => p.tabId)).toBe(true));
    const id = activeSplit().id;
    expect(panes()[0].tabId).toBe(first);

    act(() =>
      openInSplit({ kind: "newPane", splitTabId: id }, () => {
        shell!.tabs.openMultiInstance("notes");
      }),
    );
    await waitFor(() => expect(panes()).toHaveLength(3));

    act(() => shell!.split.viewActions(id).showInPane(panes()[2].id, null));
    const empty = panes()[2];
    act(() =>
      openInSplit({ kind: "pane", splitTabId: id, paneId: empty.id }, () => {
        shell!.tabs.openMultiInstance("notes");
      }),
    );
    await waitFor(() => expect(panes()[2].tabId).toBeTruthy());

    // Nothing to split from the dashboard, and a new pane needs a split.
    act(() => shell!.tabs.setActive("dashboard"));
    const open = vi.fn();
    act(() => openInSplit({ kind: "newSplit" }, open));
    act(() => openInSplit({ kind: "newPane", splitTabId: first }, open));
    expect(open).not.toHaveBeenCalled();
  });

  it("makes a split from a tab dropped on a plain view", async () => {
    await ready();
    const first = openNotes();
    const second = openNotes();
    drop(
      { kind: "tab", tabId: first, label: "a" },
      { paneId: null, target: "center" },
    );
    expect(shell!.split.active).toBeNull();
    drop(
      { kind: "tab", tabId: first, label: "a" },
      { paneId: null, target: "left" },
    );
    expect(panes().map((p) => p.tabId)).toEqual([first, second]);
    expect(shell!.split.focusedPaneId).toBe(panes()[0].id);
  });

  it("drops a tab into or beside a pane, and moves panes", async () => {
    await ready();
    const first = openNotes();
    const second = openNotes();
    const third = openNotes();
    act(() =>
      shell!.split.handleAction({
        kind: "split",
        tabId: third,
        edge: "bottom",
      }),
    );
    const id = activeSplit().id;
    const empty = panes().find((p) => !p.tabId)!;
    drop(
      { kind: "tab", tabId: first, label: "a" },
      { paneId: empty.id, target: "center" },
    );
    expect(panes().map((p) => p.tabId)).toEqual([third, first]);

    drop(
      { kind: "tab", tabId: second, label: "b" },
      { paneId: panes()[0].id, target: "right" },
    );
    expect(panes()).toHaveLength(3);
    expect(panes().map((p) => p.tabId)).toContain(second);

    const before = panes().map((p) => p.tabId);
    drop(
      { kind: "pane", splitTabId: id, paneId: panes()[0].id, label: "c" },
      { paneId: panes()[2].id, target: "left" },
    );
    expect(panes().map((p) => p.tabId)).not.toEqual(before);
    drop(
      { kind: "pane", splitTabId: id, paneId: panes()[0].id, label: "c" },
      { paneId: null, target: "left" },
    );
    expect(splitOf(id)).toBeDefined();
  });

  it("ignores a drop into a pane when the active tab is not a split", async () => {
    await ready();
    const first = openNotes();
    drop(
      { kind: "tab", tabId: first, label: "a" },
      { paneId: "p1", target: "center" },
    );
    expect(shell!.split.active).toBeNull();
  });
});

describe("useSplit palette and hotkeys", () => {
  it("splits, zooms and closes panes from the palette", async () => {
    await ready();
    const first = openNotes();
    const zoom = palette.find((e) => e.id === "core.split.zoom")!;
    expect(zoom.when?.()).toBe(false);
    runPalette("core.split.right");
    expect(panes().map((p) => p.tabId)).toEqual([first, null]);
    expect(zoom.when?.()).toBe(true);
    runPalette("core.split.down");
    expect(panes()).toHaveLength(3);
    runPalette("core.split.zoom");
    expect(activeSplit().split.zoomedPaneId).toBe(
      activeSplit().split.focusedPaneId,
    );
    runPalette("core.split.closePane");
    expect(panes()).toHaveLength(2);
    const reconnect = palette.find(
      (e) => e.id === "core.reconnectDisconnected",
    )!;
    await act(async () => {
      await reconnect.run(shell!.callbacks);
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(toast).toHaveBeenCalledWith(
      "No disconnected terminals are ready to reconnect",
    );
  });

  it("moves between panes and zooms with the keyboard", async () => {
    await ready();
    openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "splitActive", edge: "right" }),
    );
    const split = activeSplit();
    const [left, right] = panes();
    expect(shell!.split.focusedPaneId).toBe(right.id);

    const view = document.createElement("div");
    view.dataset.splitView = split.id;
    for (const [pane, x] of [
      [left, 0],
      [right, 100],
    ] as const) {
      const el = document.createElement("div");
      el.dataset.splitPaneId = pane.id;
      el.getBoundingClientRect = () =>
        ({
          left: x,
          top: 0,
          right: x + 100,
          bottom: 100,
          width: 100,
          height: 100,
        }) as DOMRect;
      view.appendChild(el);
    }
    document.body.appendChild(view);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          code: "ArrowLeft",
          altKey: true,
        }),
      );
    });
    expect(shell!.split.focusedPaneId).toBe(left.id);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Enter",
          key: "Enter",
          ctrlKey: true,
          shiftKey: true,
        }),
      );
    });
    expect(activeSplit().split.zoomedPaneId).toBe(left.id);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Backslash",
          key: "|",
          ctrlKey: true,
          shiftKey: true,
        }),
      );
    });
    expect(panes()).toHaveLength(3);
  });

  it("shows the split when a tab inside it is activated", async () => {
    await ready();
    const first = openNotes();
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: first, edge: "right" }),
    );
    const id = activeSplit().id;
    act(() => shell!.split.viewActions(id).focusPane(panes()[1].id));
    act(() => shell!.tabs.setActive("dashboard"));
    act(() => shell!.tabs.setActive(first));
    expect(shell!.tabs.activeId).toBe(id);
    expect(shell!.split.focusedPaneId).toBe(panes()[0].id);
  });
});

describe("useSplit host tools in a pane", () => {
  const host = { id: 5, name: "web" } as never;
  function registerTools() {
    for (const id of ["term", "files", "stats"]) {
      registerTabType({ id, titleKey: "nav.notes", component: () => null });
    }
  }
  function openHostTab(type: string): string {
    let id = "";
    act(() => {
      id = shell!.tabs.open(host, type, undefined, { forceNewTab: true });
    });
    return id;
  }
  async function hostSplit() {
    registerTools();
    await ready();
    const term = openHostTab("term");
    const files = openHostTab("files");
    act(() =>
      shell!.split.handleAction({ kind: "split", tabId: term, edge: "right" }),
    );
    const id = activeSplit().id;
    const empty = panes().find((p) => !p.tabId)!;
    act(() => shell!.split.emptyPane.pickTab(id, empty.id, files));
    expect(panes().map((p) => p.tabId)).toEqual([term, files]);
    return { id, term, files };
  }

  it("switches only the picked pane and keeps the split", async () => {
    const { id, term, files } = await hostSplit();
    const [left, right] = panes();
    act(() => shell!.split.showTool(left.id, host, { type: "stats" }));
    await waitFor(() =>
      expect(
        shell!.tabs.list.find((t) => t.id === panes()[0].tabId)?.type,
      ).toBe("stats"),
    );
    expect(shell!.tabs.activeId).toBe(id);
    expect(panes().map((p) => p.id)).toEqual([left.id, right.id]);
    expect(panes()[1].tabId).toBe(files);
    expect(activeSplit().split.focusedPaneId).toBe(left.id);
    // The terminal that was in the pane stays open, out of the split.
    const old = shell!.tabs.list.find((t) => t.id === term);
    expect(old?.parentSplitTabId).toBeUndefined();

    // Picking the terminal again brings the same session back.
    act(() => shell!.split.showTool(left.id, host, { type: "term" }));
    expect(panes().map((p) => p.tabId)).toEqual([term, files]);
    expect(shell!.tabs.activeId).toBe(id);
    expect(shell!.tabs.list.filter((t) => t.type === "term")).toHaveLength(1);
  });

  it("focuses a pane that already shows the picked tab", async () => {
    const { id, files } = await hostSplit();
    const [left, right] = panes();
    act(() => shell!.split.viewActions(id).focusPane(left.id));
    act(() => shell!.split.showTool(left.id, host, { tabId: files }));
    expect(activeSplit().split.focusedPaneId).toBe(right.id);
    act(() => shell!.split.showTool(left.id, host, { type: "term" }));
    expect(activeSplit().split.focusedPaneId).toBe(left.id);
    expect(panes()).toHaveLength(2);
  });

  it("aims what the main row opens at the focused pane", async () => {
    const { id, term } = await hostSplit();
    const [left, right] = panes();
    act(() => shell!.split.viewActions(id).focusPane(right.id));
    act(() => shell!.split.aimFocusedPane());
    const stats = openHostTab("stats");
    expect(shell!.tabs.activeId).toBe(id);
    expect(panes().map((p) => p.tabId)).toEqual([term, stats]);
    expect(panes()[0].id).toBe(left.id);
  });

  it("does nothing when the front tab is not a split", async () => {
    registerTools();
    await ready();
    const term = openHostTab("term");
    act(() => shell!.split.showTool("pane", host, { type: "stats" }));
    act(() => shell!.split.aimFocusedPane());
    expect(shell!.tabs.activeId).toBe(term);
    expect(shell!.tabs.list.some((t) => t.type === "stats")).toBe(false);
  });
});

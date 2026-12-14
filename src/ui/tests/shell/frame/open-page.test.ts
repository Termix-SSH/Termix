import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "@/types/ui-types";

const mocks = vi.hoisted(() => ({
  requestManage: vi.fn(),
  patchCompanionState: vi.fn(),
  applies: true,
}));
vi.mock("@/manage/manage-requests", () => ({
  requestManage: mocks.requestManage,
}));
vi.mock("@/shell/tab-registry", () => ({
  getTabType: (type: string) =>
    type === "terminal" ? { id: "terminal", commandTarget: true } : undefined,
}));
vi.mock("@/shell/terminal-side-list", () => ({
  listCompanionDefs: () => [
    { id: "snippets", pluginId: undefined },
    { id: "notes.notes", pluginId: "notes" },
  ],
  companionApplies: () => mocks.applies,
  companionKey: (tab: Tab) => `key-${tab.id}`,
  patchCompanionState: mocks.patchCompanionState,
}));

import {
  closePageWith,
  frontTab,
  openBesideTerminal,
  openPageWith,
} from "@/shell/frame/open-page";
import { makeSplitTab } from "@/shell/split/split-tabs";
import {
  createPane,
  createSplitNode,
  createSplitState,
} from "@/shell/split/split-tree";

function tab(id: string, type = "terminal"): Tab {
  return { id, instanceId: `i-${id}`, type, label: id, openedAt: 0 } as Tab;
}

beforeEach(() => {
  mocks.requestManage.mockReset();
  mocks.patchCompanionState.mockReset();
  mocks.applies = true;
});

describe("frontTab", () => {
  it("is the active tab, or the focused pane of a split", () => {
    const a = tab("a");
    const b = tab("b", "files");
    expect(frontTab([a, b], "b")).toBe(b);
    expect(frontTab([a, b], "missing")).toBeUndefined();
    const second = createPane("b");
    const state = createSplitState(
      createSplitNode("row", [createPane("a"), second]),
    );
    const split = makeSplitTab(
      "s",
      "Split",
      {
        ...state,
        focusedPaneId: second.id,
      },
      0,
    );
    expect(frontTab([a, b, split], split.id)).toBe(b);
  });
});

describe("openBesideTerminal", () => {
  it("opens a list beside a terminal, by id or plugin id", () => {
    expect(openBesideTerminal(tab("a"), "snippets")).toBe(true);
    expect(mocks.patchCompanionState).toHaveBeenLastCalledWith("key-a", {
      seen: true,
      openId: "snippets",
    });
    expect(openBesideTerminal(tab("a"), "notes")).toBe(true);
    expect(mocks.patchCompanionState).toHaveBeenLastCalledWith("key-a", {
      seen: true,
      openId: "notes.notes",
    });
  });

  it("does nothing off a terminal or for other pages", () => {
    expect(openBesideTerminal(undefined, "snippets")).toBe(false);
    expect(openBesideTerminal(tab("f", "files"), "snippets")).toBe(false);
    expect(openBesideTerminal(tab("a"), "dashboard")).toBe(false);
    mocks.applies = false;
    expect(openBesideTerminal(tab("a"), "snippets")).toBe(false);
    expect(mocks.patchCompanionState).not.toHaveBeenCalled();
  });
});

describe("openPageWith", () => {
  it("opens beside the terminal first, then hosts, then the page tab", () => {
    const openSingleton = vi.fn();
    const deps = { tabs: [tab("a")], activeId: "a", openSingleton };
    openPageWith(deps, "snippets");
    expect(openSingleton).not.toHaveBeenCalled();
    openPageWith(deps, "hosts");
    expect(mocks.requestManage).toHaveBeenCalledWith({
      kind: "browse",
      mode: "hosts",
    });
    openPageWith(deps, "dashboard");
    expect(openSingleton).toHaveBeenCalledWith("dashboard");
  });

  it("closes an open page and ignores one that is not open", () => {
    const close = vi.fn();
    const tabs = [tab("a"), tab("d", "dashboard")];
    closePageWith({ tabs, activeId: "a", close }, "dashboard");
    expect(close).toHaveBeenCalledWith("d");
    closePageWith({ tabs, activeId: "a", close }, "snippets");
    expect(close).toHaveBeenCalledTimes(1);
  });
});

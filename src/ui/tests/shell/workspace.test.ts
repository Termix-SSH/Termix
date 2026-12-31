import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerTabType, resetTabTypes } from "@/registry/tab-registry";
import { makeSplitTab } from "@/shell/split/split-tabs";
import {
  createPane,
  createSplitNode,
  createSplitState,
} from "@/shell/split/split-tree";
import { arrangeOpened, captureTabs, openableHere } from "@/shell/workspace";
import type { Host, Tab, WorkspaceTabSnapshot } from "@/types/ui-types";

beforeEach(() => {
  registerTabType({ id: "terminal", component: () => null, persistent: true });
  registerTabType({
    id: "web-endpoint",
    component: () => null,
    inLayouts: false,
  });
});
afterEach(() => resetTabTypes());

const host = (name: string, syncId: string | null = `sync-${name}`) =>
  ({ id: name, name, syncId }) as unknown as Host;
const tab = (id: string, more: Partial<Tab> = {}): Tab => ({
  id,
  instanceId: id,
  type: "terminal",
  label: id,
  openedAt: 0,
  host: host(id),
  ...more,
});
const inFolder = (folder: string | null) =>
  ({ current: { folderToSave: async () => folder } }) as never;
const dashboard = tab("dashboard", { type: "dashboard", host: undefined });

describe("captureTabs", () => {
  it("keeps splits, groups, names, order, the front tab and folders", async () => {
    const a = tab("a", { terminalRef: inFolder("/var/log"), group: "Prod" });
    const b = tab("b", { customLabel: "Logs", label: "Logs" });
    const c = tab("c", { terminalRef: inFolder(null) });
    const root = createSplitNode("row", [createPane("a"), createPane("b")]);
    const split = {
      ...makeSplitTab("s", "Pair", createSplitState(root)),
      group: "Prod",
    };
    const { payload, skipped } = await captureTabs(
      [dashboard, c, split, a, b],
      split.id,
    );
    expect(skipped).toEqual([]);
    const slot = (label: string) =>
      payload.tabs.find((entry) => entry.label === label)?.slotId;
    expect(payload.tabs).toHaveLength(3);
    expect(payload.tabs.find((t) => t.label === "a")).toMatchObject({
      group: "Prod",
      hostSyncId: "sync-a",
      data: { initialPath: "/var/log" },
    });
    expect(payload.tabs.find((t) => t.label === "c")?.data).toBeUndefined();
    const saved = payload.splits?.[0];
    expect(saved).toMatchObject({ label: "Pair", group: "Prod" });
    expect(payload.activeSlotId).toBe(saved?.slotId);
    expect(payload.order).toEqual([
      slot("c"),
      saved?.slotId,
      slot("a"),
      slot("Logs"),
    ]);
  });

  it("names what can't be opened again, and drops secrets", async () => {
    const { payload, skipped } = await captureTabs(
      [
        dashboard,
        tab("quick", { host: host("quick", null) }),
        tab("page", { type: "web-endpoint" }),
        tab("a", { data: { password: "hunter2", executeCommand: "ls" } }),
      ],
      "dashboard",
    );
    expect(skipped).toEqual(["quick", "page"]);
    expect(payload.tabs.map((t) => t.label)).toEqual(["a"]);
    expect(JSON.stringify(payload)).not.toContain("hunter2");
    expect(payload.activeSlotId).toBeNull();
  });

  it("still saves when a terminal can't say its folder", async () => {
    const broken = {
      current: { folderToSave: () => Promise.reject(new Error("gone")) },
    } as never;
    const { payload } = await captureTabs(
      [tab("a", { terminalRef: broken })],
      "a",
    );
    expect(payload.tabs).toHaveLength(1);
  });
});

const snapshot = (
  slotId: string,
  more: Partial<WorkspaceTabSnapshot> = {},
): WorkspaceTabSnapshot => ({
  slotId,
  type: "terminal",
  hostSyncId: null,
  hostNameSnapshot: null,
  label: slotId,
  ...more,
});

describe("opening", () => {
  it("leaves out and names tabs nothing here can show", () => {
    const { payload, skipped } = openableHere({
      version: 2,
      activeSlotId: null,
      tabs: [snapshot("a"), snapshot("b", { type: "gone", label: "Notes" })],
    });
    expect(payload.tabs.map((t) => t.slotId)).toEqual(["a"]);
    expect(skipped).toEqual(["Notes"]);
  });

  it("puts names, groups and the order back, after what was open", () => {
    const arranged = arrangeOpened(
      [dashboard, tab("1"), tab("old"), tab("2"), tab("3")],
      {
        version: 2,
        activeSlotId: null,
        tabs: [
          snapshot("x", { group: "Prod" }),
          snapshot("y", { customLabel: "Logs" }),
          snapshot("z", { group: "Prod" }),
        ],
        order: ["z", "y", "x"],
      },
      new Map([
        ["x", "1"],
        ["y", "2"],
        ["z", "3"],
      ]),
    );
    expect(arranged.map((t) => [t.id, t.label, t.group])).toEqual([
      ["dashboard", "dashboard", undefined],
      ["old", "old", undefined],
      ["3", "3", "Prod"],
      ["1", "1", "Prod"],
      ["2", "Logs", undefined],
    ]);
  });
});

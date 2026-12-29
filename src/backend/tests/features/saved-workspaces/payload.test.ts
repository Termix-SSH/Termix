import { describe, expect, it } from "vitest";
import {
  parseWorkspacePayload,
  readWorkspaceName,
  readWorkspacePayload,
  startPageWorkspace,
  workspaceStartPage,
} from "../../../../types/saved-workspaces/payload.js";

const split = {
  slotId: "s",
  label: "Split 1",
  group: "Prod",
  focusedPaneId: "p1",
  root: {
    kind: "split",
    id: "n",
    direction: "row",
    sizes: [60, 40],
    children: [
      { kind: "pane", id: "p1", tabId: "a" },
      { kind: "pane", id: "p2", tabId: null },
    ],
  },
};
const tab = (slotId: string, more: object = {}) => ({
  slotId,
  type: "terminal",
  hostSyncId: `host-${slotId}`,
  hostNameSnapshot: slotId,
  label: slotId,
  ...more,
});

describe("reading a workspace", () => {
  it("keeps tabs, splits, groups, names, folders and the order", () => {
    const payload = {
      version: 2,
      tabs: [
        tab("a", { customLabel: "Logs", data: { initialPath: "/var/log" } }),
        tab("b", { group: "Prod" }),
      ],
      activeSlotId: "s",
      splits: [split],
      order: ["b", "s", "a"],
    };
    expect(readWorkspacePayload(payload)).toEqual(payload);
  });

  it("drops secrets, commands, live sessions and fields it does not know", () => {
    const read = readWorkspacePayload({
      version: 2,
      activeSlotId: null,
      sidebar: { left: {} },
      extra: "x",
      tabs: [
        tab("a", {
          password: "hunter2",
          data: {
            password: "hunter2",
            nested: { privateKey: "k", keep: 1 },
            executeCommand: "mysql -phunter2",
            attachSessionId: "live",
          },
        }),
      ],
    });
    expect(read).toEqual({
      version: 2,
      activeSlotId: null,
      tabs: [tab("a", { data: { nested: { keep: 1 } } })],
    });
  });

  it("reads the old plugin's split and folder fields", () => {
    const read = readWorkspacePayload({
      version: 1,
      tabs: [tab("a", { initialPath: "/srv" })],
      activeSlotId: "a",
      splitMode: "2-way",
      paneTabIds: ["a", null],
    });
    expect(read?.tabs[0].data).toEqual({ initialPath: "/srv" });
    expect(read?.splitMode).toBe("2-way");
    expect(read?.paneTabIds).toEqual(["a", null]);
  });

  it("refuses what is no workspace or too big", () => {
    expect(readWorkspacePayload(null)).toBeNull();
    expect(readWorkspacePayload({ tabs: "x" })).toBeNull();
    expect(
      readWorkspacePayload({ tabs: Array.from({ length: 201 }, () => ({})) }),
    ).toBeNull();
    expect(
      readWorkspacePayload({
        tabs: [tab("a", { data: { text: "x".repeat(300_000) } })],
      }),
    ).toBeNull();
    expect(parseWorkspacePayload("{")).toBeNull();
    expect(parseWorkspacePayload(4)).toBeNull();
  });

  it("drops a split that nests too deep or has a broken pane", () => {
    let root: unknown = { kind: "pane", id: "p", tabId: "a" };
    for (let i = 0; i < 20; i++) {
      root = {
        kind: "split",
        id: `${i}`,
        direction: "row",
        sizes: [],
        children: [root],
      };
    }
    const read = readWorkspacePayload({
      tabs: [tab("a")],
      splits: [
        { ...split, root },
        { ...split, root: { ...split.root, children: [{ kind: "pane" }] } },
      ],
    });
    expect(read?.splits).toEqual([]);
  });

  it("takes names of 1 to 80 characters", () => {
    expect(readWorkspaceName("  Morning  ")).toBe("Morning");
    expect(readWorkspaceName("  ")).toBeNull();
    expect(readWorkspaceName("x".repeat(81))).toBeNull();
    expect(readWorkspaceName(5)).toBeNull();
  });

  it("names a workspace as the start page", () => {
    expect(startPageWorkspace(workspaceStartPage("abc"))).toBe("abc");
    expect(startPageWorkspace("hosts")).toBeNull();
  });
});

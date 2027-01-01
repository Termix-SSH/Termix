import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { Host, Tab } from "@/types/ui-types";
import type { SplitSummary } from "@/shell/split/split-tabs";
import { DropdownMenu, DropdownMenuContent } from "@/components/dropdown-menu";

const m = vi.hoisted(() => ({
  hosts: [] as unknown[],
  summaries: [] as unknown[],
  handleAction: vi.fn(),
  edit: vi.fn(),
  reconnectAll: vi.fn(),
  refresh: vi.fn(),
  close: vi.fn(),
  setGroup: vi.fn(),
  reorder: vi.fn(),
  moveToWindow: vi.fn(),
  isMobile: false,
  list: [] as unknown[],
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts ? `${key}:${JSON.stringify(opts)}` : key,
  }),
}));
vi.mock("@/registry/tab-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isSessionTabType: (type: string) => type === "terminal",
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    isMobile: m.isMobile,
    tabs: {
      moveToWindow: m.moveToWindow,
      refresh: m.refresh,
      reconnectAll: m.reconnectAll,
      close: m.close,
      handleFor: () => undefined,
      setGroup: m.setGroup,
      list: m.list,
      topLevel: m.list,
      reorder: m.reorder,
    },
    hosts: { list: m.hosts, edit: m.edit },
    split: { handleAction: m.handleAction, summaries: m.summaries },
  })),
}));

import { TabMenuItems } from "@/shell/frame/TabMenu";
import { askGroupName, useGroupNaming } from "@/shell/tab-groups";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  m.hosts = [];
  m.summaries = [];
  m.list = [];
  m.isMobile = false;
});

const host = { id: "7", name: "web-01" } as unknown as Host;
const terminal = { id: "terminal-1", type: "terminal", label: "web-01" } as Tab;

function menu(tab: Tab, onRename?: () => void) {
  return render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <TabMenuItems tab={tab} menu="dropdown" onRename={onRename} />
      </DropdownMenuContent>
    </DropdownMenu>,
  );
}

describe("tab menu", () => {
  const split: SplitSummary = {
    id: "split-1",
    label: "Split 1",
    full: false,
    panes: [
      { id: "p1", index: 1, tabId: "terminal-9", label: "db-01" },
      { id: "p2", index: 2, tabId: null, label: null },
    ],
  };

  it("moves a connected terminal to its own window, not on a phone", () => {
    const connected = {
      ...terminal,
      terminalRef: {
        current: {
          getShareTarget: () => ({ hostId: 7, sessionId: "s-1" }),
        },
      },
    } as unknown as Tab;
    menu(connected);
    fireEvent.click(screen.getByText("nav.moveToWindow"));
    expect(m.moveToWindow).toHaveBeenCalledWith("terminal-1");
    cleanup();

    m.isMobile = true;
    menu(connected);
    expect(screen.queryByText("nav.moveToWindow")).toBeNull();
    cleanup();

    m.isMobile = false;
    menu(terminal);
    expect(screen.queryByText("nav.moveToWindow")).toBeNull();
  });

  it("splits the tab right or down", () => {
    menu(terminal);
    fireEvent.click(screen.getByText("splitScreen.splitDown"));
    expect(m.handleAction).toHaveBeenCalledWith({
      kind: "split",
      tabId: "terminal-1",
      edge: "bottom",
    });
  });

  it("lists every pane of every split and adds to one", () => {
    m.summaries = [split];
    menu(terminal);
    expect(
      screen.getByText('splitScreen.paneItem:{"index":1,"label":"db-01"}'),
    ).toBeTruthy();
    fireEvent.click(screen.getByText('splitScreen.paneEmptyItem:{"index":2}'));
    expect(m.handleAction).toHaveBeenCalledWith({
      kind: "addToPane",
      tabId: "terminal-1",
      splitTabId: "split-1",
      paneId: "p2",
    });
  });

  it("disables new panes on a full split", () => {
    m.summaries = [{ ...split, full: true }];
    menu(terminal);
    const item = screen
      .getByText("splitScreen.newPaneRight")
      .closest("[role=menuitem]");
    expect(item?.getAttribute("data-disabled")).not.toBeNull();
  });

  it("offers unsplit on a split tab instead of splitting it", () => {
    const splitTab = {
      id: "split-1",
      type: "split-screen",
      label: "Split 1",
      split: {
        root: { kind: "pane", id: "p1", tabId: null },
        focusedPaneId: "p1",
      },
    } as Tab;
    menu(splitTab);
    expect(screen.queryByText("splitScreen.splitRight")).toBeNull();
    fireEvent.click(screen.getByText("splitScreen.unsplit"));
    expect(m.handleAction).toHaveBeenCalledWith({
      kind: "unsplit",
      splitTabId: "split-1",
    });
  });

  it("refreshes sessions only, and reconnects from any tab", () => {
    menu({ id: "f", type: "file_manager", label: "Files" } as Tab);
    expect(screen.queryByText("nav.refreshTab")).toBeNull();
    fireEvent.click(screen.getByText("nav.reconnectDisconnectedTerminals"));
    expect(m.reconnectAll).toHaveBeenCalledOnce();
  });

  it("opens the saved host's editor", () => {
    const saved = { ...host, name: "web-01 (renamed)" };
    m.hosts = [saved];
    menu({ ...terminal, host } as Tab);
    fireEvent.click(screen.getByText("hosts.editHostAction"));
    expect(m.edit).toHaveBeenCalledWith(saved);
  });

  it("hides Edit host for a host that is not saved or not editable", () => {
    menu({ ...terminal, host } as Tab);
    expect(screen.queryByText("hosts.editHostAction")).toBeNull();
    cleanup();
    m.hosts = [{ ...host, isShared: true, permissionLevel: "connect" }];
    menu({ ...terminal, host } as Tab);
    expect(screen.queryByText("hosts.editHostAction")).toBeNull();
  });

  it("renames and closes", () => {
    const onRename = vi.fn();
    menu(terminal, onRename);
    fireEvent.click(screen.getByText("nav.renameTab"));
    expect(onRename).toHaveBeenCalledOnce();
    cleanup();
    menu(terminal);
    expect(screen.queryByText("nav.renameTab")).toBeNull();
    fireEvent.click(screen.getByText("nav.close"));
    expect(m.close).toHaveBeenCalledWith("terminal-1");
  });

  it("closes the other tabs of the bar but never the dashboard", async () => {
    m.list = [
      { ...terminal, id: "dashboard", type: "dashboard" },
      terminal,
      { ...terminal, id: "two" },
      { ...terminal, id: "three" },
    ];
    menu(terminal, vi.fn());
    fireEvent.click(screen.getByText("nav.closeOtherTabs"));
    await vi.waitFor(() => expect(m.close).toHaveBeenCalledTimes(2));
    expect(m.close.mock.calls).toEqual([["two"], ["three"]]);
    cleanup();
    m.list = [terminal];
    menu(terminal, vi.fn());
    expect(screen.queryByText("nav.closeOtherTabs")).toBeNull();
  });

  it("moves a tab along the bar without dragging", () => {
    const other = { ...terminal, id: "other" };
    m.list = [terminal, other];
    menu(terminal, vi.fn());
    fireEvent.keyDown(screen.getByText("nav.moveTab"), { key: "ArrowRight" });
    const back = screen.getByText("nav.moveTabBack").closest("[role=menuitem]");
    expect(back?.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(screen.getByText("nav.moveTabOn"));
    expect(m.reorder).toHaveBeenCalledWith([other, terminal]);
    m.list = [];
  });
});

describe("tab groups in the tab menu", () => {
  const open = () =>
    fireEvent.keyDown(screen.getByText("nav.tabGroup"), { key: "ArrowRight" });

  it("moves a tab to a group that is open, or out of its own", () => {
    m.list = [{ ...terminal, id: "other", group: "prod" }];
    menu(terminal);
    open();
    expect(screen.queryByText("nav.noGroup")).toBeNull();
    fireEvent.click(screen.getByText("prod"));
    expect(m.setGroup).toHaveBeenCalledWith("terminal-1", "prod");

    cleanup();
    menu({ ...terminal, group: "prod" });
    open();
    fireEvent.click(screen.getByText("nav.noGroup"));
    expect(m.setGroup).toHaveBeenLastCalledWith("terminal-1", null);
  });

  it("asks for the name of a new group", async () => {
    const { result } = renderHook(() => useGroupNaming());
    menu(terminal);
    open();
    act(() => void fireEvent.click(screen.getByText("nav.newGroup")));
    expect(result.current).toBe("terminal-1");
    act(() => askGroupName(null));
  });
});

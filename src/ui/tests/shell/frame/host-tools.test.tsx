import { describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";

const m = vi.hoisted(() => {
  const host = { id: "9", name: "Testing" };
  const tool = (id: string, tabType: string) => ({
    id,
    titleKey: id,
    icon: () => <svg data-testid={`${id}-icon`} />,
    kind: "open",
    tabType,
    when: () => true,
  });
  return {
    target: vi.fn(),
    close: vi.fn(),
    toggle: vi.fn(),
    menuItems: [
      { actionId: "terminal.duplicateTab", titleKey: "dupe" },
      { actionId: "snippets.togglePanel", titleKey: "Snippets panel" },
      { actionId: "file-manager.openFromTab", titleKey: "Open folder" },
      { actionId: "share.start", titleKey: "Share" },
    ] as { actionId: string; titleKey: string; pluginId?: string }[],
    phone: false,
    sideOpen: null as null | string,
    folder: null as null | string,
    invoke: vi.fn(async () => {}),
    focus: vi.fn(),
    host,
    tool,
    split: {
      active: null as null | { id: string },
      focusedPaneId: null as null | string,
      activeFull: false,
      handleAction: vi.fn(),
      summaries: [],
      showTool: vi.fn(),
      aimFocusedPane: vi.fn(),
    },
    tabs: [
      { id: "t1", type: "terminal", host, label: "Testing" },
      { id: "t2", type: "terminal", host, label: "Testing (password)" },
      { id: "e1", type: "file-editor", host, label: "notes.txt" },
    ] as Array<Record<string, unknown>>,
  };
});

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    tabs: {
      list: m.tabs,
      activeId: "t1",
      setActive: vi.fn(),
      connectHost: vi.fn(),
      refresh: vi.fn(),
      reconnectAll: vi.fn(),
      close: m.close,
      open: vi.fn(),
      handleFor: () => ({ shellFolder: () => m.folder, focus: m.focus }),
    },
    split: m.split,
    hosts: { edit: vi.fn(), list: [m.host] },
    callbacks: { openRailView: vi.fn() },
  })),
}));
vi.mock("@/hooks/use-mobile", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useIsMobile: () => m.phone,
}));
vi.mock("@/registry/host-contributions", () => ({
  useHostActions: () => [],
  hostActionsFor: () => [
    {
      id: "endpoint",
      titleKey: "Endpoint",
      label: () => "Status page",
      icon: () => null,
      items: () => [{ id: "status", label: "Status", run: m.target }],
    },
    m.tool("Packages", "packages"),
    m.tool("Files", "files"),
    m.tool("Telnet", "telnet"),
    m.tool("VNC", "vnc"),
    m.tool("RDP", "rdp"),
    m.tool("Terminal", "terminal"),
    m.tool("Terminal again", "terminal"),
  ],
  runHostAction: vi.fn(),
}));
vi.mock("@/registry/action-registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/registry/action-registry")>()),
  invokeAction: m.invoke,
}));
vi.mock("@/hooks/use-action-slot", () => ({
  useActionSlot: (slotId: string) => (slotId === "tab.menu" ? m.menuItems : []),
}));
vi.mock("@/registry/feature-frontends", () => ({
  hasFeatureFrontend: (id: string) => !id.startsWith("plugin-"),
}));
vi.mock("@/shell/ActionSlot", () => ({
  ActionSlot: () => null,
  ComponentSlot: ({
    slotId,
    props,
  }: {
    slotId: string;
    props: { lists: { id: string }[] };
  }) => <span data-testid={`slot-${slotId}`} data-lists={props.lists.length} />,
}));
vi.mock("@/registry/companion-registry", () => ({
  useCompanionDefs: () => [{ id: "snippets.snippets", titleKey: "Snippets" }],
  companionApplies: () => true,
  companionKey: (tab: { id: string }) => tab.id,
  useCompanionState: () => ({ openId: m.sideOpen, seen: true }),
  toggleCompanion: m.toggle,
}));
vi.mock("@/shell/split/SplitLayoutMenu", () => ({
  SplitLayoutMenu: () => <span data-testid="split-menu" />,
}));
vi.mock("@/shell/frame/tool-drag", () => ({ useToolDrag: () => () => ({}) }));
vi.mock("@/shell/frame/open-page", () => ({
  frontTab: (list: unknown[]) => list[0],
}));
vi.mock("@/hosts/editor/host-permissions", () => ({
  canOpenHostEditor: () => true,
}));
vi.mock("@/registry/tab-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getTabType: (type: string) =>
    type === "terminal" ? { titleKey: "Terminal" } : undefined,
}));

import { runHostAction } from "@/registry/host-contributions";
import { setCarefulHosts } from "@/lib/careful-hosts";
import { HostTools } from "@/shell/frame/HostTools";

function openMore() {
  fireEvent.pointerDown(
    screen.getByRole("button", { name: "frame.moreTools" }),
    { button: 0, ctrlKey: false },
  );
}

const row = () => screen.getByRole("tablist", { name: "frame.tools" });

describe("HostTools row", () => {
  it("names a host to be careful with next to its mark", () => {
    setCarefulHosts([{ id: 9, name: "Testing", careful: true }]);
    const { container } = render(<HostTools side={false} />);
    const mark = container.querySelector("[data-careful]")!;
    expect(mark.parentElement!.textContent).toContain("Testing");
    cleanup();
    setCarefulHosts([]);
    const plain = render(<HostTools side={false} />);
    expect(plain.container.querySelector("[data-careful]")).toBeNull();
  });

  it("leaves the name to the header on a phone, so the tools keep room", () => {
    setCarefulHosts([{ id: 9, name: "Testing", careful: true }]);
    m.phone = true;
    const { container } = render(<HostTools side={false} />);
    setCarefulHosts([]);
    expect(container.querySelector("[data-careful]")).toBeNull();
    const edit = "hosts.editHostAction";
    expect(screen.queryByRole("button", { name: edit })).toBeNull();
    openMore();
    m.phone = false;
    expect(screen.getByRole("menuitem", { name: edit })).toBeTruthy();
  });

  it("brings the open tool back into view when the row gets less room", () => {
    const resized: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(call: () => void) {
          resized.push(call);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const seen = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = seen;
    try {
      render(<HostTools side={false} />);
      seen.mockClear();
      resized.forEach((call) => call());
      expect(seen).toHaveBeenCalled();
      expect(seen.mock.contexts[0]).toBe(
        within(row()).getByRole("tab", { selected: true }),
      );
    } finally {
      Element.prototype.scrollIntoView = before;
      vi.unstubAllGlobals();
    }
  });

  it("shows a tool for every protocol the host has on, in a set order", () => {
    render(<HostTools side={false} />);
    // Labels are drawn twice, the bold copy only holds the width.
    const names = within(row())
      .getAllByRole("tab")
      .map((tab) => tab.textContent!.slice(0, tab.textContent!.length / 2));
    expect(names).toEqual([
      "frame.overview",
      "Terminal",
      "Terminal 2",
      "RDP",
      "VNC",
      "Telnet",
      "Files",
      "Packages",
      "notes.txt",
    ]);
  });

  it("gives the keys back to the terminal when its own tool is clicked", () => {
    render(<HostTools side={false} />);
    fireEvent.click(within(row()).getAllByRole("tab")[1]);
    expect(m.focus).toHaveBeenCalledOnce();
  });

  it("shows a second terminal and an opened file as tabs with a close", () => {
    render(<HostTools side={false} />);
    const closes = within(row()).getAllByTitle("nav.close");
    expect(closes).toHaveLength(2);
    fireEvent.click(closes[0]);
    expect(m.close).toHaveBeenCalledWith("t2");
    m.close.mockClear();
    const tab = closes[1].parentElement!.querySelector("[role=tab]")!;
    fireEvent.keyDown(tab, { key: "Delete" });
    expect(m.close).toHaveBeenCalledTimes(1);
  });

  it("stacks the same round tool pills in the left list", () => {
    render(<HostTools side />);
    const list = row();
    expect(list.getAttribute("aria-orientation")).toBe("vertical");
    const tabs = within(list).getAllByRole("tab");
    expect(tabs).toHaveLength(9);
    for (const tab of tabs) {
      expect(tab.dataset.slot).toBe("tool-tab");
      expect(tab.className).toContain("rounded-control");
    }
    expect(within(list).getAllByTitle("nav.close")).toHaveLength(2);
  });

  it("gives a terminal tab the terminal menu with its side lists", () => {
    render(<HostTools side={false} />);
    const slot = screen.getByTestId("slot-terminal.tools");
    expect(slot.getAttribute("data-lists")).toBe("1");
  });

  it("opens the side list from a labeled button with its shortcut", () => {
    m.toggle.mockClear();
    render(<HostTools side={false} />);
    const button = screen.getByRole("button", { name: "frame.sideList" });
    expect(button.textContent).toBe("");
    expect(button.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+L");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect(m.toggle).toHaveBeenCalledWith(m.tabs[0]);
  });

  it("marks the side list button pressed while a list is open", () => {
    m.sideOpen = "history";
    try {
      render(<HostTools side={false} />);
      const button = screen.getByRole("button", { name: "frame.sideList" });
      expect(button.getAttribute("aria-pressed")).toBe("true");
    } finally {
      m.sideOpen = null;
    }
  });

  it("shows no host tools for a plugin session on a made up host", () => {
    const fake = { id: "serial-1", name: "/dev/ttyUSB0 (9600)" };
    m.tabs.unshift({ id: "s1", type: "serial", host: fake, label: "Serial" });
    try {
      const { container } = render(<HostTools side={false} />);
      expect(container.innerHTML).toBe("");
    } finally {
      m.tabs.shift();
    }
  });
});

describe("HostTools more menu", () => {
  it("holds only host actions and tab actions, once each", () => {
    render(<HostTools side={false} />);
    openMore();
    const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
    expect(items).toEqual([
      "Status page",
      "frame.duplicateTab",
      "frame.reconnect",
      "Open folder",
      "Share",
      "frame.closeTool",
    ]);
  });

  it("opens the folder of the terminal in Files, next to the Files tool", () => {
    render(<HostTools side={false} />);
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Open folder" }));
    expect(m.invoke).toHaveBeenCalledWith(
      "file-manager.openFromTab",
      expect.anything(),
      m.tabs[0],
    );
  });

  it("has no repeated host items and no tool tabs", () => {
    render(<HostTools side={false} />);
    openMore();
    for (const name of [
      "Testing",
      "Testing (password)",
      "notes.txt",
      "Packages",
      "RDP",
      "dupe",
      "Snippets panel",
    ])
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
  });

  it("puts many plugin items in a menu of their own", () => {
    const before = m.menuItems;
    m.menuItems = [
      ...before,
      ...[1, 2, 3, 4].map((n) => ({
        actionId: `panel-${n}`,
        titleKey: `Panel ${n}`,
        pluginId: `plugin-${n}`,
      })),
    ];
    render(<HostTools side={false} />);
    openMore();
    expect(screen.getByRole("menuitem", { name: "Share" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Panel 1" })).toBeNull();
    fireEvent.keyDown(screen.getByRole("menuitem", { name: "nav.plugins" }), {
      key: "ArrowRight",
    });
    fireEvent.click(screen.getByRole("menuitem", { name: "Panel 3" }));
    expect(m.invoke).toHaveBeenCalledWith(
      "panel-3",
      expect.anything(),
      m.tabs[0],
    );
    m.menuItems = before;
  });

  it("starts the menu with an item, not an empty strip", () => {
    render(<HostTools side={false} />);
    openMore();
    const menu = screen.getByRole("menu");
    expect(menu.firstElementChild?.getAttribute("role")).toBe("menuitem");
  });

  it("runs a plugin tool with one target", () => {
    render(<HostTools side={false} />);
    openMore();
    fireEvent.click(screen.getByRole("menuitem", { name: "Status page" }));
    expect(m.target).toHaveBeenCalledWith(m.host, expect.anything());
  });
});

describe("HostTools beside a terminal", () => {
  it("opens Files in the folder the shell went to", () => {
    const openTab = vi.fn();
    const files = () => {
      vi.mocked(runHostAction).mockClear();
      render(<HostTools side={false} />);
      fireEvent.click(within(row()).getByRole("tab", { name: /^Files/ }));
      cleanup();
      return vi.mocked(runHostAction).mock.calls[0][0];
    };
    expect(files().run).toBeUndefined();
    m.folder = "/srv/app";
    try {
      files().run?.(m.host as never, { openTab } as never);
    } finally {
      m.folder = null;
    }
    expect(openTab).toHaveBeenCalledWith(m.host, "files", {
      data: { initialPath: "/srv/app" },
    });
  });

  it("leaves a copy of a terminal to the terminal, which knows its folder", () => {
    render(<HostTools side={false} />);
    openMore();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "frame.duplicateTab" }),
    );
    expect(m.invoke).toHaveBeenCalledWith(
      "terminal.duplicateTab",
      expect.anything(),
      expect.objectContaining({ id: "t1" }),
    );
  });
});

describe("HostTools in a split", () => {
  function inSplit(run: () => void) {
    m.split.active = { id: "split-1" };
    m.split.focusedPaneId = "p1";
    try {
      run();
    } finally {
      m.split.active = null;
      m.split.focusedPaneId = null;
      m.split.showTool.mockClear();
      m.split.aimFocusedPane.mockClear();
    }
  }

  it("shows a picked tool in the focused pane", () =>
    inSplit(() => {
      render(<HostTools side={false} />);
      fireEvent.click(within(row()).getByRole("tab", { name: /^Files/ }));
      expect(m.split.showTool).toHaveBeenCalledWith(
        "p1",
        m.host,
        { type: "files" },
        expect.objectContaining({ id: "Files" }),
      );
      fireEvent.click(within(row()).getByRole("tab", { name: /^notes\.txt/ }));
      expect(m.split.showTool).toHaveBeenCalledWith("p1", m.host, {
        tabId: "e1",
      });
    }));

  it("aims what a More item opens at the focused pane", () =>
    inSplit(() => {
      render(<HostTools side={false} />);
      openMore();
      fireEvent.click(screen.getByRole("menuitem", { name: "Status page" }));
      expect(m.split.aimFocusedPane).toHaveBeenCalled();
      expect(m.target).toHaveBeenCalled();
    }));

  it("keeps a row with the split menu when the focused pane has no host", () =>
    inSplit(() => {
      const saved = m.tabs.splice(0, m.tabs.length);
      try {
        render(<HostTools side={false} />);
        expect(screen.getByRole("toolbar")).toBeTruthy();
        expect(screen.getByTestId("split-menu")).toBeTruthy();
        expect(screen.queryByRole("tablist")).toBeNull();
      } finally {
        m.tabs.push(...saved);
      }
    }));

  it("shows nothing for a hostless tab outside a split", () => {
    const saved = m.tabs.splice(0, m.tabs.length);
    try {
      const { container } = render(<HostTools side={false} />);
      expect(container.innerHTML).toBe("");
    } finally {
      m.tabs.push(...saved);
    }
  });
});

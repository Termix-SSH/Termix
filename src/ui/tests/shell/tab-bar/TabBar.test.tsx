import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { type Tab } from "@/types/ui-types";

vi.mock("react-i18next", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});
vi.mock("@/app-api", async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const merged: Record<string, unknown> = { ...original };
  const factories: Array<
    (importOriginal: <T = Record<string, unknown>>() => Promise<T>) => unknown
  > = [
    () => ({
      useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) =>
          opts ? `${key}:${JSON.stringify(opts)}` : key,
      }),
    }),
  ];
  for (const factory of factories) {
    Object.assign(
      merged,
      await factory((async () => ({ ...merged })) as never),
    );
  }
  return merged;
});

vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    tabs: {
      refresh: vi.fn(),
      reconnectAll: vi.fn(),
      close: vi.fn(),
      handleFor: () => undefined,
      setGroup: vi.fn(),
      list: [],
      topLevel: [],
    },
    hosts: { list: [], edit: vi.fn() },
    split: { handleAction: vi.fn(), summaries: [] },
  })),
}));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isElectron: () => true,
}));
vi.mock("@/registry/tab-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isSessionTabType: (type: string) => type === "terminal",
}));

import { setCarefulHosts } from "@/lib/careful-hosts";
import { TabBar } from "@/shell/tab-bar/TabBar";
import { saveTabTitleWidth } from "@/shell/tab-bar/tab-title-width";
import { setLayout } from "@/shell/layout/use-layout";

afterEach(cleanup);

const tabs = [
  { id: "dashboard", type: "dashboard", label: "Dashboard" },
  { id: "terminal-1", type: "terminal", label: "web-01" },
] as Tab[];

function props(
  overrides: Partial<ComponentProps<typeof TabBar>> = {},
): ComponentProps<typeof TabBar> {
  return {
    tabs,
    activeTabId: "dashboard",
    activeSplitFull: false,
    onSetActiveTab: () => {},
    onCloseTab: () => {},
    onRefreshTab: () => {},
    onReorderTabs: () => {},
    onSplitAction: () => {},
    isAppFullscreen: false,
    onToggleAppFullscreen: () => {},
    ...overrides,
  };
}

// The tab itself, with the buttons beside it.
const boxOf = (tab: HTMLElement) =>
  tab.closest<HTMLElement>("[data-slot=bar-tab]")!;

describe("TabBar workspace continuity", () => {
  it("shows the careful mark on the tabs of a marked host", () => {
    setCarefulHosts([{ id: 7, name: "web-01", careful: true }]);
    const { container, getAllByRole } = render(
      <TabBar
        {...props({
          tabs: [
            tabs[0],
            { ...tabs[1], host: { id: "7", name: "web-01" } } as Tab,
          ],
        })}
      />,
    );
    const marks = container.querySelectorAll("[data-careful]");
    expect(marks).toHaveLength(1);
    const tab = getAllByRole("tab").find((item) =>
      item.textContent!.includes("web-01"),
    )!;
    expect(boxOf(tab).contains(marks[0])).toBe(true);
    setCarefulHosts([]);
  });

  it("marks only the tab in front", () => {
    const { getAllByRole, rerender } = render(<TabBar {...props()} />);
    const active = () =>
      getAllByRole("tab").filter(
        (tab) => tab.getAttribute("aria-selected") === "true",
      );
    expect(active()).toHaveLength(1);
    expect(active()[0].getAttribute("aria-label")).toBe("nav.dashboard");

    rerender(<TabBar {...props({ activeTabId: "terminal-1" })} />);

    expect(active()).toHaveLength(1);
    expect(active()[0].textContent).toContain("web-01");
    expect(boxOf(active()[0]).className).toContain("rounded-t-control");
  });

  it("hangs tabs from the top line when the bar sits under the page", () => {
    const { getAllByRole, getByRole } = render(
      <TabBar {...props({ activeTabId: "terminal-1", bottom: true })} />,
    );
    const front = getAllByRole("tab").find(
      (tab) => tab.getAttribute("aria-selected") === "true",
    )!;
    expect(boxOf(front).className).toContain("rounded-b-control");
    expect(boxOf(front).className).toContain("tab-mark-bottom");
    expect(boxOf(front).className).not.toContain("tab-mark-top");
    const bar = getByRole("tablist").parentElement!;
    expect(bar.className).toContain("line-t");
    expect(bar.className).not.toContain("line-b");
  });

  it("gives every tab an icon and every closable tab a close button", () => {
    const pages = [
      ...tabs,
      { id: "c", type: "credentials", label: "Credentials" },
      { id: "x", type: "some-unknown-page", label: "Mystery" },
    ] as Tab[];
    const { getAllByRole } = render(<TabBar {...props({ tabs: pages })} />);
    for (const tab of getAllByRole("tab")) {
      expect(tab.querySelector("svg")).toBeTruthy();
      if (tab.getAttribute("aria-label") === "nav.dashboard") continue;
      expect(within(boxOf(tab)).getByLabelText("nav.close")).toBeTruthy();
    }
  });

  it("closes a tab from its close button without selecting it", () => {
    const onCloseTab = vi.fn();
    const onSetActiveTab = vi.fn();
    const { getByLabelText } = render(
      <TabBar {...props({ onCloseTab, onSetActiveTab })} />,
    );
    fireEvent.click(getByLabelText("nav.close"));
    expect(onCloseTab).toHaveBeenCalledWith("terminal-1");
    expect(onSetActiveTab).not.toHaveBeenCalled();
  });

  it("activates a workspace immediately when its tab is clicked", () => {
    const onSetActiveTab = vi.fn();
    const { getByText } = render(<TabBar {...props({ onSetActiveTab })} />);

    fireEvent.click(getByText("web-01"));

    expect(onSetActiveTab).toHaveBeenCalledWith("terminal-1");
  });
});

describe("TabBar long tab titles", () => {
  const longName = "rhiz3k-HP-ProDesk-600-G6-Desktop-Mini-PC";
  const longTabs = [
    ...tabs,
    { id: "terminal-2", type: "terminal", label: longName },
  ] as Tab[];

  it("truncates a long hostname and keeps the full name as a tooltip", () => {
    const { getByText } = render(<TabBar {...props({ tabs: longTabs })} />);
    const title = getByText(longName);

    expect(title).toBeTruthy();
    expect(title.classList.contains("truncate")).toBe(true);
    expect(title.classList.contains("min-w-0")).toBe(true);
    expect(title.getAttribute("title")).toBe(longName);
  });

  it("caps the tab width on mobile only", () => {
    const { getByText } = render(<TabBar {...props({ tabs: longTabs })} />);
    const tabRoot = getByText(longName).closest(
      "[data-slot=bar-tab]",
    ) as HTMLElement;
    const classes = Array.from(tabRoot.classList);

    expect(
      classes.some((c) => c.startsWith("max-w-") && c !== "max-w-none"),
    ).toBe(true);
    expect(classes).toContain("md:max-w-none");
  });

  it("keeps the refresh and close buttons on a long connection tab", () => {
    const { getByText } = render(
      <TabBar {...props({ tabs: longTabs, activeTabId: "terminal-2" })} />,
    );
    const tabRoot = getByText(longName).closest(
      "[data-slot=bar-tab]",
    ) as HTMLElement;

    expect(within(tabRoot).getByLabelText("nav.refreshTab")).toBeTruthy();
    expect(within(tabRoot).getByLabelText("nav.close")).toBeTruthy();
  });

  it("caps the title at the default width with an ellipsis", () => {
    localStorage.removeItem("tabTitleMaxWidth");
    const { getByText } = render(<TabBar {...props({ tabs: longTabs })} />);
    const title = getByText(longName);

    expect(title.style.maxWidth).toBe("200px");
    expect(title.classList.contains("truncate")).toBe(true);
  });

  it("follows the tab title width setting", () => {
    localStorage.removeItem("tabTitleMaxWidth");
    const { getByText } = render(<TabBar {...props({ tabs: longTabs })} />);

    act(() => saveTabTitleWidth("small"));
    expect(getByText(longName).style.maxWidth).toBe("120px");
    act(() => saveTabTitleWidth("large"));
    expect(getByText(longName).style.maxWidth).toBe("320px");
    act(() => saveTabTitleWidth("none"));
    expect(getByText(longName).style.maxWidth).toBe("");
    localStorage.removeItem("tabTitleMaxWidth");
  });

  it("still shows a short name in full", () => {
    const { getByText } = render(<TabBar {...props({ tabs: longTabs })} />);
    const title = getByText("web-01");

    expect(title).toBeTruthy();
    expect(title.getAttribute("title")).toBe("web-01");
  });
});

describe("TabBar right click menu", () => {
  it("opens the shared tab menu and renames in place", () => {
    const onRenameTab = vi.fn();
    const view = render(<TabBar {...props({ onRenameTab })} />);
    fireEvent.contextMenu(view.getByText("web-01"));
    expect(view.getByText("splitScreen.splitRight")).toBeTruthy();
    fireEvent.click(view.getByText("nav.renameTab"));
    const input = view.getByLabelText("nav.renameTab") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "db" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameTab).toHaveBeenCalledWith("terminal-1", "db");
  });

  it("leaves the name field focused and gives focus back to the tab", () => {
    vi.useFakeTimers();
    const onRenameTab = vi.fn();
    const view = render(<TabBar {...props({ onRenameTab })} />);
    fireEvent.contextMenu(view.getByText("web-01"));
    fireEvent.click(view.getByText("nav.renameTab"));
    act(() => {
      vi.runAllTimers();
    });
    const input = view.getByLabelText("nav.renameTab");
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    act(() => {
      vi.runAllTimers();
    });
    expect(onRenameTab).not.toHaveBeenCalled();
    expect(document.activeElement?.getAttribute("role")).toBe("tab");
    vi.useRealTimers();
  });

  it("gives the dashboard tab no menu", () => {
    const view = render(<TabBar {...props()} />);
    fireEvent.contextMenu(view.getByLabelText("nav.dashboard"));
    expect(view.queryByText("nav.close")).toBeNull();
  });
});

describe("tab groups in the bar", () => {
  const grouped = [
    tabs[0],
    ...tabs.slice(1).map((tab) => ({ ...tab, group: "prod" })),
  ];

  afterEach(() => localStorage.clear());

  it("folds a group away and keeps the tab in front", () => {
    const { getByRole, queryByText, getByText } = render(
      <TabBar {...props({ tabs: grouped, activeTabId: "dashboard" })} />,
    );
    const chip = getByRole("tab", { name: /nav.groupTabs/ });
    expect(chip.getAttribute("aria-expanded")).toBe("true");
    expect(getByText("web-01").closest('[role="tab"]')!.textContent).toContain(
      "nav.inGroup",
    );
    fireEvent.click(chip);
    expect(chip.getAttribute("aria-expanded")).toBe("false");
    expect(queryByText("web-01")).toBeNull();
    fireEvent.click(chip);
    expect(queryByText("web-01")).not.toBeNull();
  });

  it("names a tab's group in the list of all tabs", () => {
    const { getByRole } = render(
      <TabBar {...props({ tabs: grouped, activeTabId: "dashboard" })} />,
    );
    fireEvent.keyDown(getByRole("button", { name: "nav.allTabs" }), {
      key: "Enter",
    });
    expect(getByRole("menuitem", { name: /web-01/ }).textContent).toContain(
      "prod",
    );
  });
});

describe("TabBar hidden buttons", () => {
  const show = (on: boolean) =>
    act(() => setLayout({ tabRefreshButton: on, tabCloseButton: on }));
  const front = { activeTabId: "terminal-1" };

  afterEach(() => {
    cleanup();
    show(true);
    vi.useRealTimers();
  });

  it("leaves out the buttons Layout turns off", () => {
    show(false);
    const view = render(<TabBar {...props(front)} />);
    expect(view.queryByLabelText("nav.refreshTab")).toBeNull();
    expect(view.queryByLabelText("nav.close")).toBeNull();
    const box = boxOf(view.getByRole("tab", { name: /web-01/ }));
    expect(box.className).not.toContain("pe-2");
  });

  it("still closes with a middle click and Delete", () => {
    show(false);
    const onCloseTab = vi.fn();
    const view = render(<TabBar {...props({ ...front, onCloseTab })} />);
    const tab = view.getByRole("tab", { name: /web-01/ });
    fireEvent(tab, new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    fireEvent.keyDown(tab, { key: "Delete" });
    expect(onCloseTab.mock.calls).toEqual([["terminal-1"], ["terminal-1"]]);
  });

  it("opens the tab menu on a long press, where Close is", () => {
    vi.useFakeTimers();
    // The test DOM knows no pointer to capture.
    vi.spyOn(HTMLElement.prototype, "setPointerCapture").mockImplementation(
      () => {},
    );
    show(false);
    const view = render(<TabBar {...props(front)} />);
    fireEvent.pointerDown(view.getByText("web-01"), { pointerType: "touch" });
    act(() => void vi.advanceTimersByTime(800));
    expect(view.getByRole("menuitem", { name: /nav.close/ })).toBeTruthy();
  });

  it("survives the dragged tab closing under the pointer", () => {
    HTMLElement.prototype.setPointerCapture = () => {};
    const onReorderTabs = vi.fn();
    const three = [
      ...tabs,
      { id: "terminal-2", type: "terminal", label: "web-02" },
    ] as Tab[];
    const view = render(<TabBar {...props({ tabs: three, onReorderTabs })} />);
    fireEvent(
      view.getByText("web-02"),
      new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
    );
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 40 }));
    });
    view.rerender(<TabBar {...props({ onReorderTabs })} />);
    act(() => {
      window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60 }));
      window.dispatchEvent(new MouseEvent("pointerup", {}));
    });
    expect(view.queryByText("web-02")).toBeNull();
    expect(onReorderTabs).not.toHaveBeenCalled();
  });

  it("hands focus to the front tab when the focused one closes", () => {
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
      scrolled.push(this.textContent ?? "");
    };
    const three = [
      ...tabs,
      { id: "terminal-2", type: "terminal", label: "web-02" },
    ] as Tab[];
    const view = render(
      <TabBar {...props({ tabs: three, activeTabId: "terminal-2" })} />,
    );
    expect(scrolled.at(-1)).toContain("web-02");
    act(() => view.getByRole("tab", { name: /web-02/ }).focus());
    view.rerender(<TabBar {...props({ activeTabId: "terminal-1" })} />);
    expect(document.activeElement).toBe(
      view.getByRole("tab", { name: /web-01/ }),
    );
  });
});

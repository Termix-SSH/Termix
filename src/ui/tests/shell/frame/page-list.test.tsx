import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderHook } from "@testing-library/react";

const m = vi.hoisted(() => ({
  railPins: undefined as string[] | undefined,
  railPinsSet: false,
  template: null as null | { pins: string[]; locked?: boolean },
  openRailView: vi.fn(),
  setActive: vi.fn(),
  close: vi.fn(),
  active: undefined as undefined | { type: string },
  topLevel: [] as { id: string; type: string; label: string; host?: unknown }[],
}));

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginUiPreferences: () => ({
    values: { railPins: m.railPins, railPinsSet: m.railPinsSet },
  }),
}));
vi.mock("@/features/classic-layout/interface-defaults", () => ({
  useInterfaceDefaults: () => ({ template: m.template }),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => ({})),
  saveUiPreferences: vi.fn(async () => undefined),
}));
vi.mock("@/features", () => ({
  hasFeatureFrontend: (id: string) => !["notes", "wiki"].includes(id),
}));
vi.mock("@/sidebar/rail-items", () => {
  const icon = () => null;
  const items = [
    { id: "snippets", labelKey: "Snippets", icon },
    { id: "port-forwarding", labelKey: "Tunnels", icon },
    { id: "alerts", labelKey: "Alerts", icon },
    { id: "notes", labelKey: "Notes", icon, pluginId: "notes" },
    { id: "gone", labelKey: "Gone", icon, hidden: true },
  ];
  return {
    RAIL_ITEMS: items,
    listRegisteredRailItems: () => [],
    useRailItems: () => items,
  };
});
vi.mock("@/shell/tab-registry", () => {
  const types = [
    {
      id: "wiki",
      titleKey: "Wiki",
      singleton: true,
      hostless: true,
      pluginId: "wiki",
    },
    { id: "terminal", singleton: false, requiresHost: true },
  ];
  return {
    getTabType: (id: string) => (id === "dashboard" ? { id } : undefined),
    useTabTypes: () => types,
  };
});
vi.mock("@/shell/controller/ShellControllerProvider", () => ({
  useShellController: () => ({
    callbacks: { openRailView: m.openRailView },
    tabs: {
      active: m.active,
      activeId: "",
      topLevel: m.topLevel,
      setActive: m.setActive,
      close: m.close,
    },
  }),
}));

import { PageList } from "@/shell/frame/PageList";
import { usePagePins, usePages } from "@/shell/frame/pages";
import { ALWAYS_PINNED_BEFORE } from "@/shell/layout/layout-settings";
import {
  loadLayout,
  resetLayoutStore,
  setPinnedPages,
} from "@/shell/layout/use-layout";

beforeEach(() => {
  m.railPins = undefined;
  m.railPinsSet = false;
  m.template = null;
  m.active = undefined;
  m.topLevel = [];
  m.openRailView.mockReset();
  m.close.mockReset();
  localStorage.clear();
  loadLayout("ada");
});
afterEach(() => resetLayoutStore());

describe("usePages", () => {
  it("lists core pages first, then plugin pages, and leaves out alerts", () => {
    const { result } = renderHook(() => usePages());
    expect(result.current.map((p) => [p.id, p.group])).toEqual([
      ["dashboard", "core"],
      ["snippets", "core"],
      ["port-forwarding", "core"],
      ["notes", "plugin"],
      ["wiki", "plugin"],
    ]);
  });
});

describe("usePagePins", () => {
  it("pins what the 26.12 rail showed by default", () => {
    const { result } = renderHook(() => usePagePins());
    expect(result.current).toEqual({
      pinned: [
        "dashboard",
        "snippets",
        "credentials",
        "connections",
        "quick-connect",
        "plugins",
        "local-terminal",
      ],
      locked: false,
    });
  });

  it("carries over old rail pins until the user pins something", () => {
    m.railPinsSet = true;
    m.railPins = ["notes"];
    const { result, rerender } = renderHook(() => usePagePins());
    expect(result.current.pinned).toEqual([...ALWAYS_PINNED_BEFORE, "notes"]);
    act(() => setPinnedPages(["snippets"]));
    rerender();
    expect(result.current.pinned).toEqual(["snippets"]);
  });

  it("uses the admin template, and locks it when the admin says so", () => {
    m.template = { pins: ["wiki"] };
    const { result, rerender } = renderHook(() => usePagePins());
    expect(result.current).toEqual({
      pinned: [...ALWAYS_PINNED_BEFORE, "wiki"],
      locked: false,
    });
    act(() => setPinnedPages(["snippets"]));
    m.template = { pins: ["wiki"], locked: true };
    rerender();
    expect(result.current).toEqual({
      pinned: [...ALWAYS_PINNED_BEFORE, "wiki"],
      locked: true,
    });
  });
});

describe("PageList", () => {
  it("shows All hosts and pinned pages and opens them", () => {
    act(() => setPinnedPages(["dashboard", "notes"]));
    render(<PageList />);
    fireEvent.click(screen.getByText("frame.allHosts"));
    expect(m.openRailView).toHaveBeenCalledWith("hosts");
    fireEvent.click(screen.getByText("Notes"));
    expect(m.openRailView).toHaveBeenCalledWith("notes");
    expect(screen.queryByText("Snippets")).toBeNull();
  });

  it("pins from More pages, with plugin pages in their own group", async () => {
    render(<PageList />);
    fireEvent.click(screen.getByText("frame.morePages"));
    expect(await screen.findByText("frame.pluginPages")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "frame.pin" })[0]);
    expect(screen.getAllByText("Snippets").length).toBeGreaterThan(0);
  });

  it("keeps More pages inside the window so the last page can be reached", async () => {
    render(<PageList />);
    fireEvent.click(screen.getByText("frame.morePages"));
    const group = await screen.findByText("frame.pluginPages");
    const menu = group.closest("[data-area=float]") ?? group.parentElement!;
    expect(menu.className).toContain(
      "max-h-(--radix-popover-content-available-height)",
    );
  });

  it("hides pin buttons when the admin locked the pages", async () => {
    m.template = { pins: ["notes"], locked: true };
    render(<PageList />);
    fireEvent.click(screen.getByText("frame.morePages"));
    await screen.findByText("frame.pluginPages");
    expect(screen.queryByRole("button", { name: "frame.pin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "frame.unpin" })).toBeNull();
  });

  it("reorders pinned pages by drag and drop", () => {
    act(() => setPinnedPages(["dashboard", "snippets", "notes"]));
    render(<PageList />);
    const data = new Map<string, string>();
    const dataTransfer = {
      types: ["application/x-termix-page"],
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
    };
    fireEvent.dragStart(screen.getByText("Notes"), { dataTransfer });
    fireEvent.drop(screen.getByText("tab.dashboard"), { dataTransfer });
    const labels = screen
      .getAllByRole("button")
      .map((b) => b.textContent)
      .filter((text) =>
        ["tab.dashboard", "Snippets", "Notes"].includes(text ?? ""),
      );
    expect(labels).toEqual(["Notes", "tab.dashboard", "Snippets"]);
  });

  it("lists open pages that are not pinned, with a close button", () => {
    m.topLevel = [
      { id: "t1", type: "wiki", label: "Wiki" },
      { id: "t2", type: "terminal", label: "web", host: { id: 1 } },
      { id: "dashboard", type: "dashboard", label: "Dashboard" },
    ];
    render(<PageList />);
    expect(screen.getByText("Wiki")).toBeTruthy();
    expect(screen.queryByText("web")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "common.close" }));
    expect(m.close).toHaveBeenCalledWith("t1");
  });
});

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
  prefs: {} as Record<string, unknown>,
}));

vi.mock("@/look/use-theme", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTheme: () => ({ accent: "#e5484d" }),
}));
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app-api")>()),
  useTranslation: () => ({ t: (key: string) => key }),
  usePluginUiPreferences: () => ({
    values: { railPins: m.railPins, railPinsSet: m.railPinsSet },
  }),
}));
vi.mock("@/shell/interface-defaults", () => ({
  useInterfaceDefaults: () => ({ template: m.template }),
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => m.prefs),
  saveUiPreferences: vi.fn(async () => undefined),
}));
vi.mock("@/registry/feature-frontends", () => ({
  hasFeatureFrontend: (id: string) => !["notes", "wiki"].includes(id),
}));
vi.mock("@/sidebar/rail-items", () => {
  const icon = () => null;
  const items = [
    { id: "hosts", labelKey: "Hosts", icon },
    { id: "credentials", labelKey: "Credentials", icon },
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
vi.mock("@/registry/tab-registry", () => {
  const types = [
    {
      id: "wiki",
      titleKey: "Wiki",
      singleton: true,
      hostless: true,
      pluginId: "wiki",
    },
    {
      id: "notes-inventory",
      titleKey: "Notes",
      singleton: true,
      hostless: true,
      pluginId: "notes",
    },
    { id: "vault-unlock", titleKey: "Unlock", singleton: true, hostless: true },
    { id: "terminal", singleton: false, requiresHost: true },
    { id: "homepage", titleKey: "Homepage", singleton: true, hostless: true },
    { id: "settings", titleKey: "Settings", singleton: true, hostless: true },
  ];
  return {
    getTabType: (id: string) => (id === "dashboard" ? { id } : undefined),
    useTabTypes: () => types,
  };
});
vi.mock("@/shell/controller/shell-context", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("../mock-shell")).mockShellContext(() => ({
    callbacks: { openRailView: m.openRailView },
    tabs: {
      active: m.active,
      activeId: "",
      topLevel: m.topLevel,
      setActive: m.setActive,
      close: m.close,
    },
  })),
}));

import { PageMenu } from "@/shell/frame/PageMenu";
import { PinnedPages } from "@/shell/frame/PinnedPages";
import {
  clampPinnedHeight,
  movePin,
  pinnedContentHeight,
} from "@/shell/frame/pinned-pages-math";
import { usePagePins, usePages } from "@/shell/frame/pages";
import { DEFAULT_PAGE_PINS, moveOldPins } from "@/types/layout-settings";
import {
  loadLayout,
  readPins,
  resetLayoutStore,
  setPinnedPages,
} from "@/shell/layout/use-layout";

beforeEach(() => {
  m.railPins = undefined;
  m.railPinsSet = false;
  m.template = null;
  m.active = undefined;
  m.topLevel = [];
  m.prefs = {};
  m.openRailView.mockReset();
  m.close.mockReset();
  localStorage.clear();
  loadLayout("ada");
});
afterEach(() => resetLayoutStore());

describe("usePages", () => {
  it("lists core pages first, then plugin pages, without alerts, Settings or Homepage", () => {
    const { result } = renderHook(() => usePages());
    expect(result.current.map((p) => [p.id, p.group])).toEqual([
      ["dashboard", "core"],
      ["hosts", "core"],
      ["credentials", "core"],
      ["snippets", "core"],
      ["port-forwarding", "core"],
      ["notes", "plugin"],
      ["wiki", "plugin"],
    ]);
  });
});

describe("usePagePins", () => {
  it("pins Dashboard, Hosts and Credentials by default", () => {
    const { result } = renderHook(() => usePagePins());
    expect(result.current).toEqual({
      pinned: ["dashboard", "hosts", "credentials"],
      locked: false,
    });
  });

  it("carries over old rail pins after the defaults until the user pins something", () => {
    m.railPinsSet = true;
    m.railPins = ["notes", "credentials"];
    const { result, rerender } = renderHook(() => usePagePins());
    expect(result.current.pinned).toEqual([...DEFAULT_PAGE_PINS, "notes"]);
    act(() => setPinnedPages(["snippets"]));
    rerender();
    expect(result.current.pinned).toEqual(["snippets"]);
  });

  it("uses the admin template, and locks it when the admin says so", () => {
    m.template = { pins: ["wiki"] };
    const { result, rerender } = renderHook(() => usePagePins());
    expect(result.current).toEqual({
      pinned: [...DEFAULT_PAGE_PINS, "wiki"],
      locked: false,
    });
    act(() => setPinnedPages(["snippets"]));
    m.template = { pins: ["wiki"], locked: true };
    rerender();
    expect(result.current).toEqual({
      pinned: [...DEFAULT_PAGE_PINS, "wiki"],
      locked: true,
    });
  });
});

describe("old pins", () => {
  it("adds Hosts after Dashboard, or first, once", () => {
    expect(moveOldPins(["dashboard", "snippets"])).toEqual([
      "dashboard",
      "hosts",
      "snippets",
    ]);
    expect(moveOldPins(["snippets"])).toEqual(["hosts", "snippets"]);
    expect(moveOldPins(["snippets", "hosts"])).toEqual(["snippets", "hosts"]);
  });

  it("prefers the new pins and moves the old ones only when there are none", () => {
    expect(readPins(["credentials"], ["dashboard"])).toEqual(["credentials"]);
    expect(readPins(undefined, ["dashboard", "notes"])).toEqual([
      "dashboard",
      "hosts",
      "notes",
    ]);
    expect(readPins(undefined, undefined)).toBeUndefined();
    expect(readPins([], ["dashboard"])).toEqual([]);
  });

  it("moves pins from the server and from this browser's old copy", async () => {
    resetLayoutStore();
    localStorage.setItem(
      "termix_layout_v1:" + encodeURIComponent("") + ":bob",
      JSON.stringify({ pinned: ["snippets"] }),
    );
    m.prefs = { pinnedPages: ["dashboard", "notes"] };
    loadLayout("bob");
    const { result } = renderHook(() => usePagePins());
    expect(result.current.pinned).toEqual(["hosts", "snippets"]);
    await vi.waitFor(() =>
      expect(result.current.pinned).toEqual(["dashboard", "hosts", "notes"]),
    );
  });
});

describe("PinnedPages", () => {
  it("shows only pinned pages, in order, and opens them", () => {
    act(() => setPinnedPages(["notes", "hosts"]));
    render(<PinnedPages />);
    const labels = screen.getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["Notes", "Hosts"]);
    fireEvent.click(screen.getByText("Hosts"));
    expect(m.openRailView).toHaveBeenCalledWith("hosts");
    expect(screen.queryByText("Snippets")).toBeNull();
  });

  it("never lists open pages that are not pinned", () => {
    m.topLevel = [
      { id: "settings", type: "settings", label: "Settings" },
      { id: "t1", type: "wiki", label: "Wiki" },
      { id: "homepage", type: "homepage", label: "Homepage" },
    ];
    render(<PinnedPages />);
    expect(screen.queryByText("Settings")).toBeNull();
    expect(screen.queryByText("Wiki")).toBeNull();
    expect(screen.queryByText("Homepage")).toBeNull();
    expect(screen.getByText("Hosts")).toBeTruthy();
  });

  it("leaves out pins whose page is gone, like a plugin that is off", () => {
    act(() => setPinnedPages(["gone", "dashboard", "old-plugin"]));
    render(<PinnedPages />);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "tab.dashboard",
    ]);
  });

  it("reorders pinned pages by drag and drop", () => {
    act(() => setPinnedPages(["dashboard", "snippets", "notes"]));
    render(<PinnedPages />);
    const data = new Map<string, string>();
    const dataTransfer = {
      types: ["application/x-termix-page"],
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? "",
    };
    fireEvent.dragStart(screen.getByText("Notes"), { dataTransfer });
    fireEvent.drop(screen.getByText("tab.dashboard"), { dataTransfer });
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Notes",
      "tab.dashboard",
      "Snippets",
    ]);
  });

  it("moves a pin only onto another pin", () => {
    expect(movePin(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(movePin(["a", "b"], "x", "a")).toEqual(["a", "b"]);
    expect(movePin(["a", "b"], "a", "a")).toEqual(["a", "b"]);
  });
});

describe("pinned area height", () => {
  it("leaves room for the border when dragged to the most", () => {
    const box = { scrollHeight: 96, offsetHeight: 61, clientHeight: 60 };
    const most = clampPinnedHeight(400, pinnedContentHeight(box), 500);
    expect(most - 1).toBeGreaterThanOrEqual(box.scrollHeight);
  });

  it("stays between one row and what the rows and the sidebar allow", () => {
    expect(clampPinnedHeight(100, 300, 500)).toBe(100);
    expect(clampPinnedHeight(5, 300, 500)).toBe(30);
    expect(clampPinnedHeight(400, 300, 500)).toBe(300);
    expect(clampPinnedHeight(400, 900, 250)).toBe(250);
    expect(clampPinnedHeight(400, 900, 10)).toBe(30);
  });
});

describe("PageMenu", () => {
  it("opens every page from the logo, with plugin pages in their own group", async () => {
    render(<PageMenu />);
    fireEvent.click(screen.getByRole("button", { name: "frame.pagesMenu" }));
    expect(await screen.findByText("frame.pluginPages")).toBeTruthy();
    expect(screen.queryByText("Settings")).toBeNull();
    expect(screen.queryByText("Homepage")).toBeNull();
    fireEvent.click(screen.getByText("Snippets"));
    expect(m.openRailView).toHaveBeenCalledWith("snippets");
  });

  it("pins and unpins pages", async () => {
    const { result } = renderHook(() => usePagePins());
    render(<PageMenu />);
    fireEvent.click(screen.getByRole("button", { name: "frame.pagesMenu" }));
    await screen.findByText("frame.pluginPages");
    const unpin = screen.getAllByRole("button", { name: "frame.unpin" });
    expect(unpin).toHaveLength(3);
    expect(unpin[0].getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(unpin[1]);
    expect(result.current.pinned).toEqual(["dashboard", "credentials"]);
    fireEvent.click(screen.getAllByRole("button", { name: "frame.pin" })[0]);
    expect(result.current.pinned).toEqual([
      "dashboard",
      "credentials",
      "hosts",
    ]);
  });

  it("keeps the menu inside the window so the last page can be reached", async () => {
    render(<PageMenu />);
    fireEvent.click(screen.getByRole("button", { name: "frame.pagesMenu" }));
    const group = await screen.findByText("frame.pluginPages");
    const menu = group.closest("[data-area=float]") ?? group.parentElement!;
    expect(menu.className).toContain(
      "max-h-(--radix-popover-content-available-height)",
    );
  });

  it("hides pin buttons when the admin locked the pages", async () => {
    m.template = { pins: ["notes"], locked: true };
    render(<PageMenu />);
    fireEvent.click(screen.getByRole("button", { name: "frame.pagesMenu" }));
    await screen.findByText("frame.pluginPages");
    expect(screen.queryByRole("button", { name: "frame.pin" })).toBeNull();
    expect(screen.queryByRole("button", { name: "frame.unpin" })).toBeNull();
  });
});

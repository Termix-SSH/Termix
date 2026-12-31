import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

// What 26.12.1 saved: the Dashboard's grid in the user's UI preferences and
// the Homepage's items and grid in its own tables.
const saved = vi.hoisted(() => ({
  grid: [
    "stats_bar_0|stats_bar|0|0|12|76||",
    "host_status_0|host_status|0|76|8|440||",
    "recent_activity_0|recent_activity|8|150|4|440||",
    "homepage_preview_1|homepage_preview|0|516|8|320||",
  ],
  prefs: {} as Record<string, unknown>,
  set: vi.fn(),
}));

const homepageApi = vi.hoisted(() => ({
  getHomepageItems: vi.fn(async () => [
    { id: 11, userId: "u", typeId: "clock", title: "Clock", config: "{}" },
    { id: 12, userId: "u", typeId: "notes", title: null, config: '{"a":1}' },
  ]),
  getHomepageLayout: vi.fn(async () => ({
    id: 1,
    userId: "u",
    updatedAt: "",
    layout: {
      version: 2,
      entries: [
        { itemId: 11, x: 0, y: 0, w: 6, h: 120 },
        { itemId: 12, x: 6, y: 0, w: 6, h: 200 },
      ],
    },
  })),
  saveHomepageLayout: vi.fn(async () => ({})),
  createHomepageItem: vi.fn(),
  updateHomepageItem: vi.fn(),
  deleteHomepageItem: vi.fn(),
  setHomepageApi: vi.fn(),
}));
vi.mock("@/features/homepage/api", () => homepageApi);

vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
}));

vi.mock("@/api/auth-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/auth-api")>()),
  getUserInfo: async () => ({ is_admin: true }),
}));
vi.mock("@/api/dashboard-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getUptime: async () => ({ formatted: "1d" }),
  getRecentActivity: async () => [],
}));
vi.mock("@/api/system-status-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getVersionInfo: async () => ({ localVersion: "27.1.0" }),
  getDatabaseHealth: async () => ({ status: "ok" }),
}));
vi.mock("@/api/open-tabs-api", async (original) => ({
  ...(await original<object>()),
  getActiveSessions: async () => [],
}));
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCredentials: async () => [],
}));
// Like the real context, a saved change draws the page again.
const prefsListeners = vi.hoisted(() => new Set<() => void>());
vi.mock("@/contexts/ui-preferences", async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    prefsListeners.add(listener);
    return () => prefsListeners.delete(listener);
  };
  return {
    ...(await importOriginal<object>()),
    useUiPreferencesContext: () => {
      const prefs = useSyncExternalStore(subscribe, () => saved.prefs);
      return {
        loaded: true,
        resolvePlugin: () => prefs,
        setPluginOverride: (_id: string, key: string, value: unknown) =>
          saved.set(key, value),
      };
    },
  };
});
vi.mock("@/lib/server-status", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServerStatus: () => ({ statuses: {}, getStatus: () => undefined }),
  useServerStatusMeta: () => ({ initialLoadComplete: true }),
}));

import { DashboardPage as DashboardTab } from "@/dashboard/DashboardPage";

beforeEach(() => {
  localStorage.clear();
  saved.prefs = { dashboardGrid: saved.grid };
  saved.set.mockReset();
  saved.set.mockImplementation((key: string, value: unknown) => {
    saved.prefs = { ...saved.prefs, [key]: value };
    for (const listener of prefsListeners) listener();
  });
  homepageApi.deleteHomepageItem.mockClear();
  homepageApi.saveHomepageLayout.mockClear();
});
afterEach(cleanup);

function lastGrid(): string[] {
  const calls = saved.set.mock.calls.filter(([key]) => key === "dashboardGrid");
  return calls[calls.length - 1]?.[1] as string[];
}

describe("the one dashboard", () => {
  it("shows a 26.12.1 Dashboard with the Homepage under it, nothing lost", async () => {
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    await waitFor(() => expect(lastGrid()?.join()).toContain("hp_12"));
    const grid = lastGrid();
    // The Dashboard's own cards keep their order, merged cards swapped for
    // the card they became; the preview is gone.
    expect(grid.slice(0, 3)).toEqual([
      "stats_bar_0|fleet|0|0|12|150||",
      "host_status_0|hosts|0|150|8|440||%7B%22show%22%3A%22all%22%7D",
      "recent_activity_0|recent_activity|8|150|4|440||",
    ]);
    expect(grid.some((line) => line.includes("homepage_preview"))).toBe(false);
    // Both Homepage widgets follow, under the Dashboard's bottom edge.
    const widgets = grid.slice(3).map((line) => line.split("|"));
    expect(widgets.map(([key, id]) => [key, id])).toEqual([
      ["hp_11", "homepage_item"],
      ["hp_12", "homepage_item"],
    ]);
    expect(widgets.map(([, , x, y, w]) => [x, y, w])).toEqual([
      ["0", "590", "6"],
      ["6", "590", "6"],
    ]);
    // The old rows stay: nothing is deleted, the Homepage layout is kept.
    expect(homepageApi.deleteHomepageItem).not.toHaveBeenCalled();
  });

  it("puts the Homepage under the default cards for someone who never arranged", async () => {
    saved.prefs = {};
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    await waitFor(() => expect(lastGrid()?.join()).toContain("hp_12"));
    const grid = lastGrid();
    expect(grid[0].startsWith("fleet_0|fleet|")).toBe(true);
    const keys = grid.map((line) => line.split("|")[0]);
    expect(keys.slice(-2)).toEqual(["hp_11", "hp_12"]);
  });

  it("never writes a layout cached in this browser over the saved one", async () => {
    saved.prefs = {
      dashboardGrid: ["hosts_0|hosts|0|0|12|300||"],
    };
    localStorage.setItem(
      "dashboardTab.grid",
      JSON.stringify([
        { key: "old_0", id: "recent_activity", x: 0, y: 0, w: 12, h: 300 },
      ]),
    );
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    await waitFor(() => expect(lastGrid()?.join()).toContain("hp_12"));
    const written = saved.set.mock.calls
      .filter(([key]) => key === "dashboardGrid")
      .flatMap(([, lines]) => (lines as string[] | null) ?? []);
    expect(written.some((line) => line.startsWith("old_0|"))).toBe(false);
    expect(lastGrid()[0]).toBe("hosts_0|hosts|0|0|12|300||");
  });

  it("titles the hosts card Hosts so the picker beside it says which", async () => {
    saved.prefs = {};
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    expect(await screen.findByText("nav.hosts")).toBeTruthy();
    expect(screen.getByText("dashboard.hosts.all")).toBeTruthy();
    expect(screen.queryByText("dashboard.cards.hosts")).toBeNull();
  });

  it("restores a pinned host list and follows changes to Real status colors", async () => {
    saved.prefs = {
      dashboardGrid: [
        "hosts_0|hosts|0|0|12|300||%7B%22show%22%3A%22pinned%22%7D",
      ],
    };
    const { container } = render(
      <DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />,
    );
    expect(await screen.findByText("dashboard.hosts.pinned")).toBeTruthy();
    const dashboard = container.querySelector("[data-layout=cards]")!;
    expect(dashboard.getAttribute("data-status-colors")).toBe("accent");
    localStorage.setItem(
      "hostSidebarPreferences",
      JSON.stringify({ display: { statusColorScheme: "status" } }),
    );
    window.dispatchEvent(new Event("hostSidebarPreferencesChanged"));
    await waitFor(() =>
      expect(dashboard.getAttribute("data-status-colors")).toBe("status"),
    );
  });

  it("says widgets did not load and tries again", async () => {
    saved.prefs = {
      dashboardGrid: ["hp_11|homepage_item|0|0|6|120||"],
    };
    homepageApi.getHomepageItems.mockRejectedValueOnce(new Error("no"));
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    fireEvent.click(await screen.findByText("homepage.retry"));
    await waitFor(() =>
      expect(screen.queryByText("homepage.widgetsLoadFailed")).toBeNull(),
    );
    await waitFor(() => expect(lastGrid()?.join()).toContain("hp_12"));
    expect(lastGrid()[0]).toBe("hp_11|homepage_item|0|0|6|120||");
  });
});

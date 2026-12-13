import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

// What 26.12.1 saved: the Dashboard's grid in the user's UI preferences and
// the Homepage's items and grid in its own tables.
const saved = vi.hoisted(() => ({
  grid: [
    "stats_bar_0|stats_bar|0|0|12|76||",
    "host_status_0|host_status|0|76|8|440||",
    "recent_activity_0|recent_activity|8|76|4|440||",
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
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
  usePluginUiPreferences: () => ({ values: saved.prefs, set: saved.set }),
}));

vi.mock("@/main-axios", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSSHHosts: async () => [],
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
vi.mock("@/api/credentials-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getCredentials: async () => [],
}));
vi.mock("@/contexts/UiPreferencesContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useUiPreferencesContext: () => ({ loaded: true }),
}));
vi.mock("@/lib/ServerStatusContext", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useServerStatus: () => ({ statuses: {}, getStatus: () => undefined }),
  useServerStatusMeta: () => ({ initialLoadComplete: true }),
}));

import { DashboardTab } from "@/features/classic-layout/dashboard/DashboardTab";

beforeEach(() => {
  localStorage.clear();
  saved.prefs = { dashboardGrid: saved.grid };
  saved.set.mockReset();
  saved.set.mockImplementation((key: string, value: unknown) => {
    saved.prefs = { ...saved.prefs, [key]: value };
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
    // The Dashboard's own cards keep their places; the preview is gone.
    expect(grid.slice(0, 3)).toEqual(saved.grid.slice(0, 3));
    expect(grid.some((line) => line.includes("homepage_preview"))).toBe(false);
    // Both Homepage widgets follow, under the Dashboard's bottom edge.
    const widgets = grid.slice(3).map((line) => line.split("|"));
    expect(widgets.map(([key, id]) => [key, id])).toEqual([
      ["hp_11", "homepage_item"],
      ["hp_12", "homepage_item"],
    ]);
    expect(widgets.map(([, , x, y, w]) => [x, y, w])).toEqual([
      ["0", "516", "6"],
      ["6", "516", "6"],
    ]);
    // The old rows stay: nothing is deleted, the Homepage layout is kept.
    expect(homepageApi.deleteHomepageItem).not.toHaveBeenCalled();
  });

  it("puts the Homepage under the default cards for someone who never arranged", async () => {
    saved.prefs = {};
    render(<DashboardTab onOpenSingletonTab={vi.fn()} onOpenTab={vi.fn()} />);
    await waitFor(() => expect(lastGrid()?.join()).toContain("hp_12"));
    const grid = lastGrid();
    expect(grid[0].startsWith("stats_bar_0|stats_bar|")).toBe(true);
    const keys = grid.map((line) => line.split("|")[0]);
    expect(keys.slice(-2)).toEqual(["hp_11", "hp_12"]);
  });
});

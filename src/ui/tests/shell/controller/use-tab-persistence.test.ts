import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { Tab } from "@/types/ui-types";

const api = vi.hoisted(() => ({
  getOpenTabs: vi.fn(async () => []),
  getActiveSessions: vi.fn(async () => []),
  patchOpenTab: vi.fn<(id: string, patch: unknown) => Promise<void>>(
    async () => {},
  ),
  deleteOpenTab: vi.fn(async () => {}),
}));
vi.mock("@/api/open-tabs-api", () => api);

import { useTabPersistence } from "@/shell/controller/use-tab-persistence";
import {
  createTabsStore,
  dashboardTab,
  initialTabs,
} from "@/shell/controller/tabs-state";
import { registerTabType } from "@/registry/tab-registry";

registerTabType({
  id: "notes",
  component: () => null,
  persistent: true,
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

const tab = (id: string, label = id): Tab => ({
  id,
  instanceId: id,
  type: "notes",
  label,
  openedAt: 0,
});

describe("useTabPersistence", () => {
  it("still saves a new order when another change follows right away", async () => {
    const store = createTabsStore(initialTabs(dashboardTab("Home")));
    const hosts: never[] = [];
    const { rerender } = renderHook(
      ({ tabs }: { tabs: Tab[] }) =>
        useTabPersistence({
          store,
          tabs,
          splitsRestored: false,
          hosts,
          hostsLoaded: true,
          userPrefs: {} as never,
          userPrefsLoaded: true,
          pluginsSettled: true,
          layoutDeps: [],
        }),
      { initialProps: { tabs: [tab("a"), tab("b")] } },
    );
    await act(async () => {});
    vi.useFakeTimers();

    rerender({ tabs: [tab("b"), tab("a")] });
    // A rename right after, which leaves the order as it is.
    rerender({ tabs: [tab("b", "renamed"), tab("a")] });
    act(() => void vi.advanceTimersByTime(600));

    expect(api.patchOpenTab).toHaveBeenCalledWith("b", {
      tabOrder: 0,
      tabGroup: null,
    });
  });

  it("saves only the tabs a change moved", async () => {
    const store = createTabsStore(initialTabs(dashboardTab("Home")));
    const hosts: never[] = [];
    vi.useFakeTimers();
    const { rerender } = renderHook(
      ({ tabs }: { tabs: Tab[] }) =>
        useTabPersistence({
          store,
          tabs,
          splitsRestored: false,
          hosts,
          hostsLoaded: true,
          userPrefs: {} as never,
          userPrefsLoaded: true,
          pluginsSettled: true,
          layoutDeps: [],
        }),
      { initialProps: { tabs: [tab("a"), tab("b"), tab("c")] } },
    );
    await act(async () => {});
    act(() => void vi.advanceTimersByTime(600));
    api.patchOpenTab.mockClear();

    rerender({ tabs: [tab("a"), tab("c"), tab("b")] });
    act(() => void vi.advanceTimersByTime(600));
    expect(api.patchOpenTab.mock.calls.map((call) => call[0])).toEqual([
      "c",
      "b",
    ]);
  });
});

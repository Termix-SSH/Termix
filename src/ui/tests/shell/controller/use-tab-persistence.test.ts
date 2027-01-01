import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import type { Tab } from "@/types/ui-types";

const api = vi.hoisted(() => ({
  getOpenTabs: vi.fn<() => Promise<unknown[]>>(async () => []),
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
  hostless: true,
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

  it("comes back on the tab that was in front and saves nothing that did not move", async () => {
    const saved = (id: string, tabOrder: number) => ({
      id,
      tabType: "notes",
      hostId: null,
      label: id,
      tabOrder,
      backendSessionId: null,
      tabGroup: null,
      createdAt: "2027-01-01T00:00:00Z",
    });
    localStorage.setItem("termix_frontTab", "b");
    api.getOpenTabs.mockResolvedValueOnce([saved("a", 0), saved("b", 1)]);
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
          userPrefs: { reopenTabsOnLogin: true } as never,
          userPrefsLoaded: true,
          pluginsSettled: true,
          layoutDeps: [],
        }),
      { initialProps: { tabs: store.get().tabs } },
    );
    await act(async () => {});
    expect(store.get().activeId).toBe("b");

    rerender({ tabs: store.get().tabs });
    act(() => void vi.advanceTimersByTime(600));
    expect(api.patchOpenTab).not.toHaveBeenCalled();

    act(() => store.dispatch({ type: "activate", id: "a" }));
    expect(localStorage.getItem("termix_frontTab")).toBe("a");
  });

  it("brings saved tabs back behind one opened while the page still loaded", async () => {
    const saved = (id: string, tabOrder: number) => ({
      id,
      tabType: "notes",
      hostId: null,
      label: id,
      tabOrder,
      backendSessionId: null,
      tabGroup: null,
      createdAt: "2027-01-01T00:00:00Z",
    });
    localStorage.setItem("termix_frontTab", "b");
    // The early one is saved by now too, and must not come back twice.
    api.getOpenTabs.mockResolvedValueOnce([
      saved("a", 0),
      saved("b", 1),
      saved("early", 0),
    ]);
    const store = createTabsStore(initialTabs(dashboardTab("Home")));
    store.dispatch({
      type: "open",
      tab: tab("early"),
      naming: { by: "title", title: "early" },
      now: 1,
    });
    const hosts: never[] = [];
    renderHook(() =>
      useTabPersistence({
        store,
        tabs: store.get().tabs,
        splitsRestored: false,
        hosts,
        hostsLoaded: true,
        userPrefs: { reopenTabsOnLogin: true } as never,
        userPrefsLoaded: true,
        pluginsSettled: true,
        layoutDeps: [],
      }),
    );
    await act(async () => {});
    expect(
      store
        .get()
        .tabs.slice(1)
        .map((entry) => entry.instanceId),
    ).toEqual(["early", "a", "b"]);
    expect(store.get().activeId).toBe("early");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const api = vi.hoisted(() => ({
  server: {} as Record<string, unknown>,
  saved: [] as Record<string, unknown>[],
  fail: 0,
}));
vi.mock("@/api/ui-preferences-api", () => ({
  getUiPreferences: vi.fn(async () => ({ ...api.server })),
  saveUiPreferences: vi.fn(async (body: Record<string, unknown>) => {
    if (api.fail > 0) {
      api.fail--;
      throw new Error("offline");
    }
    api.saved.push(body);
    api.server = { ...api.server, ...body };
  }),
}));

import {
  getLayout,
  loadLayout,
  resetLayout,
  resetLayoutStore,
  setLayout,
  setPinnedPages,
  togglePinnedPage,
  useLayout,
  usePinnedPages,
  usePinnedPagesSet,
} from "@/shell/layout/use-layout";

beforeEach(() => {
  api.server = {};
  api.saved = [];
  api.fail = 0;
  localStorage.clear();
});
afterEach(() => {
  resetLayoutStore();
  vi.useRealTimers();
});

describe("layout store", () => {
  it("starts as layout A with Dashboard, Hosts and Credentials pinned", async () => {
    loadLayout("ada");
    const { result } = renderHook(() => ({
      layout: useLayout(),
      pinned: usePinnedPages(),
      set: usePinnedPagesSet(),
    }));
    await waitFor(() =>
      expect(result.current.pinned).toEqual([
        "dashboard",
        "hosts",
        "credentials",
      ]),
    );
    expect(result.current.layout.tabBar).toBe("off");
    expect(result.current.set).toBe(false);
  });

  it("applies a change at once and saves only what differs", async () => {
    loadLayout("ada");
    const { result } = renderHook(() => useLayout());
    act(() => setLayout({ tabBar: "bottom", toolRow: "top" }));
    expect(result.current.tabBar).toBe("bottom");
    await waitFor(() =>
      expect(api.saved).toContainEqual({ layout: { tabBar: "bottom" } }),
    );
  });

  it("follows the user from the server and resets to the default", async () => {
    api.server = { layout: { sidebarSide: "right" }, pinnedPages: ["notes"] };
    loadLayout("ada");
    await waitFor(() => expect(getLayout().sidebarSide).toBe("right"));
    const { result } = renderHook(() => usePinnedPages());
    expect(result.current).toEqual(["hosts", "notes"]);
    act(() => resetLayout());
    expect(getLayout().sidebarSide).toBe("left");
    await waitFor(() => expect(api.saved).toContainEqual({ layout: {} }));
    expect(api.server.pinnedPages).toEqual(["notes"]);
  });

  it("paints the cached copy before the server answers", () => {
    localStorage.setItem(
      "termix_layout_v1:" +
        encodeURIComponent("") +
        ":" +
        encodeURIComponent("ada"),
      JSON.stringify({ layout: { bottomBar: false, tabBar: true } }),
    );
    loadLayout("ada");
    expect(getLayout().bottomBar).toBe("off");
    expect(getLayout().tabBar).toBe("top");
  });

  it("tries a failed save again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.fail = 1;
    loadLayout("ada");
    act(() => setLayout({ osLogos: false }));
    await vi.advanceTimersByTimeAsync(5100);
    await waitFor(() =>
      expect(api.saved).toContainEqual({ layout: { osLogos: false } }),
    );
  });

  it("pins, unpins and reorders pages", async () => {
    loadLayout("ada");
    act(() => setPinnedPages(["dashboard"]));
    act(() => togglePinnedPage("snippets"));
    const { result } = renderHook(() => usePinnedPages());
    expect(result.current).toEqual(["dashboard", "snippets"]);
    act(() => setPinnedPages(["snippets", "dashboard"]));
    expect(result.current).toEqual(["snippets", "dashboard"]);
    act(() => togglePinnedPage("dashboard"));
    expect(result.current).toEqual(["snippets"]);
    await waitFor(() =>
      expect(api.saved.at(-1)).toEqual({ pagePins: ["snippets"] }),
    );
  });

  it("prefers new pins over old ones and never writes the old key", async () => {
    api.server = { pagePins: ["credentials"], pinnedPages: ["notes"] };
    loadLayout("ada");
    const { result } = renderHook(() => usePinnedPages());
    await waitFor(() => expect(result.current).toEqual(["credentials"]));
    act(() => togglePinnedPage("dashboard"));
    await waitFor(() =>
      expect(api.saved.at(-1)).toEqual({
        pagePins: ["credentials", "dashboard"],
      }),
    );
    expect(api.server.pinnedPages).toEqual(["notes"]);
  });

  it("keeps pins in the cache under the new name", async () => {
    loadLayout("ada");
    act(() => setPinnedPages(["credentials"]));
    const raw = Object.keys(localStorage)
      .filter((k) => k.startsWith("termix_layout_v1:"))
      .map((k) => JSON.parse(localStorage.getItem(k) ?? "{}"));
    expect(raw[0].pins).toEqual(["credentials"]);
    expect(raw[0].pinned).toBeUndefined();
  });

  it("reads old cached pins once and moves them", () => {
    localStorage.setItem(
      "termix_layout_v1:" +
        encodeURIComponent("") +
        ":" +
        encodeURIComponent("ada"),
      JSON.stringify({ pinned: ["dashboard", "notes"] }),
    );
    loadLayout("ada");
    const { result } = renderHook(() => usePinnedPages());
    expect(result.current).toEqual(["dashboard", "hosts", "notes"]);
  });

  it("saves the pinned area height and start page in the layout", async () => {
    loadLayout("ada");
    act(() => setLayout({ pinnedHeight: 180, startPage: "credentials" }));
    expect(getLayout().pinnedHeight).toBe(180);
    await waitFor(() =>
      expect(api.saved).toContainEqual({
        layout: { pinnedHeight: 180, startPage: "credentials" },
      }),
    );
  });

  it("forgets the last account on sign out", async () => {
    loadLayout("ada");
    act(() => setLayout({ tabBar: "top" }));
    resetLayoutStore();
    expect(getLayout().tabBar).toBe("off");
  });
});

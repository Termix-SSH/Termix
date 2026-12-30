import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

const error = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error } }));

const api = vi.hoisted(() => ({
  getHomepageItems: vi.fn(),
  getHomepageLayout: vi.fn(),
  saveHomepageLayout: vi.fn(),
  createHomepageItem: vi.fn(),
  updateHomepageItem: vi.fn(),
  deleteHomepageItem: vi.fn(),
  setHomepageApi: vi.fn(),
}));
vi.mock("@/features/homepage/api", () => api);
vi.mock("@/features/homepage/widgets/load-widgets", () => ({
  loadWidgets: async () => {},
}));
vi.mock("@/features/homepage/widgets/WidgetRegistry", () => ({
  useWidgetTypes: () => [],
  getWidgetType: () => ({ defaultConfig: {}, defaultSize: { w: 6, h: 100 } }),
}));

import { useHomepageWidgets } from "@/features/homepage/dashboard-widgets";

const row = (id: number) => ({
  id,
  typeId: "clock",
  title: null,
  config: "{}",
});

beforeEach(() => {
  error.mockClear();
  api.getHomepageItems.mockResolvedValue([row(1), row(2)]);
  api.getHomepageLayout.mockResolvedValue(null);
});

it("says when a widget could not be added or deleted", async () => {
  api.createHomepageItem.mockRejectedValue(new Error("no"));
  api.deleteHomepageItem.mockImplementation(async (id: number) => {
    if (id === 2) throw new Error("no");
  });
  const { result } = renderHook(() => useHomepageWidgets(false));
  await waitFor(() => expect(result.current.ready).toBe(true));

  await act(async () => {
    expect(await result.current.add("clock")).toBeNull();
  });
  expect(error).toHaveBeenLastCalledWith("homepage.widgetAddFailed");

  await act(() => result.current.remove([1, 2]));
  expect(error).toHaveBeenLastCalledWith("homepage.widgetDeleteFailed");
  // The one the server kept is still on the dashboard.
  expect(result.current.items.map((item) => item.id)).toEqual([2]);
});

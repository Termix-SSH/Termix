import { renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const tabs = vi.hoisted(() => ({
  openTab: vi.fn(),
  openSingletonTab: vi.fn(),
}));
const shop = { id: "13", name: "shop-01" };
vi.mock("@/app-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTabs: () => tabs,
  useHosts: () => ({ hosts: [shop], loaded: true }),
}));
vi.mock("@/registry/tab-registry", () => ({
  getTabType: (id: string) => ({ singleton: id === "session-logs" }),
}));

import { useAlertOpener } from "@/features/alerts/open-alert";
import type { AlertItem } from "../../../../types/alerts/types.js";

const item = (tab: string | null, hostId?: number) =>
  ({
    link: tab ? { tab } : null,
    context: hostId ? { hostId } : null,
  }) as unknown as AlertItem;
const opener = (alert: AlertItem) =>
  renderHook(() => useAlertOpener()).result.current(alert);

afterEach(() => vi.clearAllMocks());

it("opens the tool on the host the alert is about", () => {
  opener(item("host-metrics", 13))?.();
  expect(tabs.openTab).toHaveBeenCalledWith(shop, "host-metrics");
  expect(tabs.openSingletonTab).not.toHaveBeenCalled();
});

it("opens a page that has no host as it is", () => {
  opener(item("session-logs", 13))?.();
  opener(item("sync"))?.();
  expect(tabs.openSingletonTab.mock.calls).toEqual([
    ["session-logs"],
    ["sync"],
  ]);
  expect(tabs.openTab).not.toHaveBeenCalled();
});

it("opens the part of Settings the alert is about", () => {
  opener({ ...item("settings"), category: "termix.admin-hold" })?.();
  expect(tabs.openSingletonTab).toHaveBeenCalledWith("settings", {
    data: { section: "security" },
  });
});

it("has nothing to open without a page or when the host is gone", () => {
  expect(opener(item(null, 13))).toBeNull();
  expect(opener(item("host-metrics", 99))).toBeNull();
});

import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ items: vi.fn() }));
vi.mock("@/app-api", () => ({ usePluginApi: () => api }));
vi.mock("@/features/alerts/api", () => ({ createAlertsApi: () => api }));
vi.mock("@/features/alerts/store", () => ({ useAlertsVersion: () => 0 }));

import type { AlertsStore } from "@/features/alerts/store";
import {
  useAlertItems,
  type AlertFilters,
} from "@/features/alerts/use-alert-items";

it("keeps the alerts of the picked filter when an older answer comes late", async () => {
  const answers: ((result: unknown) => void)[] = [];
  api.items.mockImplementation(
    () => new Promise((resolve) => answers.push(resolve)),
  );
  const store = {
    setUnread: vi.fn(),
    onRead: () => () => {},
    onRemoved: () => () => {},
  } as unknown as AlertsStore;
  const filters: AlertFilters = { unreadOnly: false, severity: "", source: "" };
  const { result, rerender } = renderHook(
    (props: AlertFilters) => useAlertItems(store, props, 50),
    { initialProps: filters },
  );
  rerender({ ...filters, severity: "critical" });
  await act(async () => answers[1]({ items: [{ id: 2 }], unread: 1 }));
  await act(async () => answers[0]({ items: [{ id: 1 }], unread: 1 }));
  expect(result.current.items.map((item) => item.id)).toEqual([2]);
});

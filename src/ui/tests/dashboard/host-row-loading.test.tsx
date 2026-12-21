import { act, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HostsCard } from "@/dashboard/core-cards";
import type { Host } from "@/types/ui-types";

vi.mock("@/components/data-view/DataSlot", () => ({
  DataSlot: ({ slotId }: { slotId: string }) => <span>{slotId}</span>,
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
afterEach(() => vi.unstubAllGlobals());

it("loads row metrics after the host scrolls into view", () => {
  let notify: (entries: { isIntersecting: boolean }[]) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: typeof notify) {
        notify = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const { queryByText } = render(
    <HostsCard
      hosts={[{ id: "1", name: "Test" } as Host]}
      activity={[]}
      show="all"
      onOpenTab={vi.fn()}
    />,
  );
  expect(queryByText("Test")).toBeTruthy();
  expect(queryByText("dashboard.hostRow")).toBeNull();
  act(() => notify([{ isIntersecting: true }]));
  expect(queryByText("dashboard.hostRow")).toBeTruthy();
  expect(queryByText("dashboard.hostRowBadge")).toBeTruthy();
});

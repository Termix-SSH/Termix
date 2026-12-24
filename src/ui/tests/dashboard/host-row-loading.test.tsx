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

it("draws a long host list in parts as it scrolls", () => {
  const ends: Array<(entries: { isIntersecting: boolean }[]) => void> = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (typeof ends)[number]) {
        ends.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  const hosts = Array.from(
    { length: 150 },
    (_, i) => ({ id: String(i), name: `Host ${i}` }) as Host,
  );
  const { queryAllByText } = render(
    <HostsCard
      hosts={hosts}
      activity={[]}
      show="all"
      isVisible={false}
      onOpenTab={vi.fn()}
    />,
  );
  const drawn = () => queryAllByText(/^Host \d+$/).length;
  expect(drawn()).toBe(60);
  act(() => ends.at(-1)!([{ isIntersecting: true }]));
  expect(drawn()).toBe(120);
  act(() => ends.at(-1)!([{ isIntersecting: true }]));
  expect(drawn()).toBe(150);
});

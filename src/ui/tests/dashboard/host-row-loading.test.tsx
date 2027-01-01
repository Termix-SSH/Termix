import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HostsCard } from "@/dashboard/core-cards";
import type { Host } from "@/types/ui-types";

vi.mock("@/components/data-view/DataSlot", () => ({
  DataSlot: ({ slotId }: { slotId: string }) => <span>{slotId}</span>,
}));
vi.mock("@/registry/host-connection-tabs", () => ({
  getDefaultConnectionTab: () => "terminal",
}));
const drawn = vi.hoisted(() => vi.fn());
vi.mock("@/components/status", () => ({
  StatusDot: () => {
    drawn();
    return null;
  },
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

it("draws stats at once for a row already on screen", () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const box = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue({ top: 100, height: 30 } as DOMRect);
  const { queryByText } = render(
    <HostsCard
      hosts={[{ id: "1", name: "Test" } as Host]}
      activity={[]}
      show="all"
      onOpenTab={vi.fn()}
    />,
  );
  expect(queryByText("dashboard.hostRow")).toBeTruthy();
  box.mockRestore();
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

it("redraws only the row whose host changed, with the newest click", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  const hosts = ["1", "2", "3"].map(
    (id) => ({ id, name: `Host ${id}`, enableSsh: true }) as Host,
  );
  const card = (list: Host[], onOpenTab = vi.fn()) => (
    <HostsCard hosts={list} activity={[]} show="pinned" onOpenTab={onOpenTab} />
  );
  const pinned = hosts.map((host) => ({ ...host, pin: true }));
  const { rerender, getByText } = render(card(pinned));
  drawn.mockClear();
  const newest = vi.fn();
  rerender(card([pinned[0], { ...pinned[1], name: "New" }, pinned[2]], newest));
  expect(drawn).toHaveBeenCalledTimes(1);
  fireEvent.click(getByText("Host 1"));
  expect(newest).toHaveBeenCalledTimes(1);
});

it("opens the overview of a host that has no way to connect", () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const host = { id: "1", name: "Test" } as Host;
  const onOpenTab = vi.fn();
  const { getByText } = render(
    <HostsCard hosts={[host]} activity={[]} show="all" onOpenTab={onOpenTab} />,
  );
  fireEvent.click(getByText("Test"));
  expect(onOpenTab).toHaveBeenCalledWith(host, "host-overview");
});

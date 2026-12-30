import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  HistoryRangeProvider,
  HistoryRangeTabs,
} from "@/features/host-metrics/cards/history-range";
import { useHistoryRange } from "@/features/host-metrics/cards/use-history-range";

const getMetricsHistory = vi.hoisted(() => vi.fn());
vi.mock("@/features/host-metrics/host-metrics-api", () => ({
  useHostMetricsApi: () => ({ getMetricsHistory }),
}));
vi.mock("@/app-api", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function Reader({ name }: { name: string }) {
  const { range, rows, loading, failed, reload } = useHistoryRange();
  return (
    <>
      <span data-testid={name}>
        {range}:{loading ? "loading" : (rows?.length ?? "none")}
        {failed && " failed"}
      </span>
      <button onClick={reload}>reload {name}</button>
    </>
  );
}

beforeEach(() => {
  localStorage.clear();
  getMetricsHistory.mockReset();
  getMetricsHistory.mockResolvedValue({
    rows: [{ ts: "a" }, { ts: "b" }],
  });
});
afterEach(cleanup);

describe("history range", () => {
  it("asks for history once for every card on the page", async () => {
    render(
      <HistoryRangeProvider hostId={4}>
        <HistoryRangeTabs />
        <Reader name="a" />
        <Reader name="b" />
        <Reader name="c" />
      </HistoryRangeProvider>,
    );
    expect(screen.getByTestId("a").textContent).toBe("live:none");
    expect(getMetricsHistory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "6h" }));
    await waitFor(() =>
      expect(screen.getByTestId("c").textContent).toBe("6h:2"),
    );
    expect(getMetricsHistory).toHaveBeenCalledTimes(1);
    expect(getMetricsHistory).toHaveBeenCalledWith(4, { range: "6h" });
    expect(
      screen.getByRole("radio", { name: "6h" }).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("remembers the range for next time", async () => {
    const first = render(
      <HistoryRangeProvider hostId={4}>
        <HistoryRangeTabs />
      </HistoryRangeProvider>,
    );
    fireEvent.click(screen.getByRole("radio", { name: "24h" }));
    first.unmount();
    render(
      <HistoryRangeProvider hostId={4}>
        <Reader name="a" />
      </HistoryRangeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("a").textContent).toBe("24h:2"),
    );
  });

  it("asks again when a failed range is retried", async () => {
    getMetricsHistory.mockRejectedValueOnce(new Error("offline"));
    localStorage.setItem("hostMetrics.range", "1h");
    render(
      <HistoryRangeProvider hostId={4}>
        <Reader name="a" />
      </HistoryRangeProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId("a").textContent).toBe("1h:none failed"),
    );
    fireEvent.click(screen.getByRole("button", { name: "reload a" }));
    await waitFor(() =>
      expect(screen.getByTestId("a").textContent).toBe("1h:2"),
    );
    expect(getMetricsHistory).toHaveBeenCalledTimes(2);
  });

  it("stays live without a host", () => {
    localStorage.setItem("hostMetrics.range", "7d");
    render(
      <HistoryRangeProvider hostId={null}>
        <Reader name="a" />
      </HistoryRangeProvider>,
    );
    expect(screen.getByTestId("a").textContent).toBe("live:none");
    expect(getMetricsHistory).not.toHaveBeenCalled();
  });
});

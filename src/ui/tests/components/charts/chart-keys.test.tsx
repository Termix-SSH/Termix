import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LineChart } from "@/components/charts/LineChart";
import { Sparkline } from "@/components/charts/Sparkline";

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const times = [0, 1, 2].map((m) => new Date(2026, 0, 1, 10, m).toISOString());
const words = () => screen.getByRole("slider").getAttribute("aria-valuetext");

it("says each line's trend and walks its points with the arrow keys", () => {
  render(
    <LineChart
      series={[{ key: "a", label: "CPU", color: "red", data: [10, null, 30] }]}
      timestamps={times}
      domain={[0, 100]}
      yFormatter={(v) => `${v}%`}
    />,
  );
  const chart = screen.getByRole("slider");
  const trend = words();
  expect(trend).toMatch(/^CPU: /);
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(words()).toMatch(/CPU 30%$/);
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(words()).toMatch(/CPU --$/);
  fireEvent.keyDown(chart, { key: "Home" });
  expect(words()).toMatch(/CPU 10%$/);
  fireEvent.keyDown(chart, { key: "ArrowLeft" });
  expect(chart.getAttribute("aria-valuenow")).toBe("0");
  fireEvent.keyDown(chart, { key: "Escape" });
  expect(words()).toBe(trend);
});

it("gives a small chart its numbers in words", () => {
  render(<Sparkline data={[5, 50, 20]} domain={[0, 100]} />);
  expect(screen.getByRole("img").getAttribute("aria-label")).toBeTruthy();
});

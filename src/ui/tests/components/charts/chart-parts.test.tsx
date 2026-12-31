import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { Sparkline } from "@/components/charts/Sparkline";
import { RadialGauge } from "@/components/charts/RadialGauge";

afterEach(cleanup);

it("keeps the area, line and optional last point when drawing a series", () => {
  const { container, rerender } = render(<Sparkline data={[1, 2]} />);
  expect(container.querySelectorAll("path")).toHaveLength(2);
  expect(container.querySelector("circle")).toBeTruthy();
  rerender(<Sparkline data={[1, 2]} showLastDot={false} />);
  expect(container.querySelector("circle")).toBeNull();
});

it("keeps the gauge caption and supplied value label", () => {
  const { getByText } = render(
    <RadialGauge value={50} label="1 GiB" caption="Memory" />,
  );
  expect(getByText("1 GiB")).toBeTruthy();
  expect(getByText("Memory")).toBeTruthy();
});

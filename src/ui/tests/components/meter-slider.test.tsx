import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Meter } from "@/components/meter";
import { Slider } from "@/components/slider";

afterEach(cleanup);

describe("Meter", () => {
  it("is a named meter when it has a name and a value", () => {
    render(<Meter percent={42.4} name="CPU" />);
    const meter = screen.getByRole("meter", { name: "CPU" });
    expect(meter.getAttribute("aria-valuenow")).toBe("42");
  });

  it("is hidden decoration without a name or a value", () => {
    const { container, rerender } = render(<Meter percent={10} />);
    const bar = container.querySelector('[data-slot="meter"]')!;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.getAttribute("role")).toBeNull();

    rerender(<Meter percent={null} name="CPU" />);
    expect(screen.queryByRole("meter")).toBeNull();
  });
});

describe("Slider", () => {
  it("puts its name on the thumb", () => {
    render(
      <Slider aria-label="Font size" defaultValue={[14]} min={8} max={32} />,
    );
    expect(screen.getByRole("slider", { name: "Font size" })).toBeTruthy();
  });
});

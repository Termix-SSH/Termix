import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { Meter } from "@/components/meter";
import { Slider } from "@/components/slider";

afterEach(cleanup);

describe("Meter", () => {
  it("is a named meter when it has a label and a value", () => {
    render(<Meter percent={42.4} label="CPU" />);
    const meter = screen.getByRole("meter", { name: "CPU" });
    expect(meter.getAttribute("aria-valuenow")).toBe("42");
  });

  it("can use the theme accent for usage instead of a status color", () => {
    const { rerender } = render(
      <Meter percent={95} label="CPU" fill="accent" />,
    );
    const fill = screen.getByRole("meter").firstElementChild;
    expect(fill?.classList.contains("bg-accent")).toBe(true);

    rerender(<Meter percent={95} label="CPU" />);
    expect(fill?.classList.contains("bg-error")).toBe(true);
  });

  it("is hidden decoration without a label or a value", () => {
    const { container, rerender } = render(<Meter percent={10} />);
    const bar = container.querySelector('[data-slot="meter"]')!;
    expect(bar.getAttribute("aria-hidden")).toBe("true");
    expect(bar.getAttribute("role")).toBeNull();

    rerender(<Meter percent={null} label="CPU" />);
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

  it("shows its value text beside the bar only when given", () => {
    const { container, rerender } = render(
      <Slider aria-label="Padding" value={[8]} max={20} />,
    );
    expect(container.querySelector('[data-slot="slider-field"]')).toBeNull();
    expect(container.querySelector("output")).toBeNull();

    rerender(
      <Slider aria-label="Padding" value={[8]} max={20} valueText="8px" />,
    );
    const field = container.querySelector('[data-slot="slider-field"]')!;
    expect(field).toBeTruthy();
    expect(field.querySelector('[data-slot="slider"]')).toBeTruthy();
    expect(field.querySelector("output")?.textContent).toBe("8px");
    expect(screen.getByRole("slider", { name: "Padding" })).toBeTruthy();
  });

  it("points out places on the bar", () => {
    const { container } = render(<Slider value={[8]} marks={[0.25, 1]} />);
    const marks = [
      ...container.querySelectorAll<HTMLElement>('[data-slot="slider-mark"]'),
    ];
    expect(marks.map(({ style }) => style.insetInlineStart)).toEqual([
      "25%",
      "100%",
    ]);
  });
});

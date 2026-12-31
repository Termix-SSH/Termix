import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePinchZoom } from "@/features/remote-desktop/guacamole-pinch-zoom";

function touch(container: HTMLElement, type: string, points: number[][]) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", {
    value: points.map(([clientX, clientY]) => ({
      target: container,
      clientX,
      clientY,
    })),
  });
  container.dispatchEvent(event);
}

function setUp(overflow: number) {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientHeight", { value: 500 });
  Object.defineProperty(container, "scrollHeight", { value: 500 + overflow });
  document.body.appendChild(container);
  const scroll = vi.fn();
  renderHook(() =>
    usePinchZoom(
      {
        containerRef: { current: container },
        displayElementRef: { current: container },
        scaleRef: { current: 1 },
        zoomRef: { current: 1 },
        touchGateRef: { current: null },
      },
      "vnc",
      true,
      (zoom) => zoom,
      scroll,
    ),
  );
  const drag = (dy: number) => {
    touch(container, "touchstart", [
      [100, 300],
      [180, 300],
    ]);
    touch(container, "touchmove", [
      [100, 300 + dy],
      [180, 300 + dy],
    ]);
    touch(container, "touchend", []);
  };
  return { drag, scroll };
}

afterEach(() => document.body.replaceChildren());

describe("two finger drag", () => {
  it("scrolls the remote desktop when there is nothing to pan", () => {
    const { drag, scroll } = setUp(0);
    drag(-70);
    expect(scroll.mock.calls.map(([step]) => step)).toEqual([1, 1]);
    scroll.mockClear();
    drag(40);
    expect(scroll).toHaveBeenCalledExactlyOnceWith(-1, { x: 140, y: 340 });
  });

  it("pans a zoomed picture and leaves the remote alone", () => {
    const { drag, scroll } = setUp(400);
    drag(-70);
    expect(scroll).not.toHaveBeenCalled();
  });
});

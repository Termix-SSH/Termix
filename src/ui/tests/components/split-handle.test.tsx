import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SplitHandle } from "@/components/split-handle";
import { layoutDragging, onLayoutDragEnd } from "@/lib/layout-drag";

let frames: FrameRequestCallback[] = [];
beforeEach(() => {
  frames = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    frames.push(cb);
    return frames.length;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames[id - 1] = () => {};
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function runFrames() {
  const now = frames;
  frames = [];
  for (const cb of now) cb(0);
}

function setup(orientation?: "vertical" | "horizontal") {
  const onResize = vi.fn();
  const onResizeStart = vi.fn();
  const onResizeEnd = vi.fn();
  render(
    <div className="relative">
      <SplitHandle
        orientation={orientation}
        label="Resize"
        onResize={onResize}
        onResizeStart={onResizeStart}
        onResizeEnd={onResizeEnd}
      />
    </div>,
  );
  return {
    handle: screen.getByRole("separator", { name: "Resize" }),
    onResize,
    onResizeStart,
    onResizeEnd,
  };
}

describe("SplitHandle", () => {
  it("reports the divider position as a percentage of its track", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      function (this: HTMLElement) {
        return this.getAttribute("role") === "separator"
          ? new DOMRect(196, 0, 8, 600)
          : new DOMRect(0, 0, 800, 600);
      },
    );
    const { handle } = setup();
    expect(handle.getAttribute("aria-valuenow")).toBe("25");
  });

  it("sends moves at most once a frame, summed", () => {
    const { handle, onResize, onResizeStart } = setup();
    fireEvent.pointerDown(handle, { button: 0, clientX: 100, pointerId: 1 });
    expect(onResizeStart).toHaveBeenCalledTimes(1);
    expect(handle.getAttribute("data-dragging")).toBe("true");
    fireEvent.pointerMove(handle, { clientX: 103, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 110, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 108, pointerId: 1 });
    expect(onResize).not.toHaveBeenCalled();
    expect(frames).toHaveLength(1);
    runFrames();
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(8);
    fireEvent.pointerMove(handle, { clientX: 108, pointerId: 1 });
    expect(frames).toHaveLength(0);
  });

  it("flushes the last move on release and ends the layout drag", () => {
    const { handle, onResize, onResizeEnd } = setup("horizontal");
    const ended = vi.fn();
    const stop = onLayoutDragEnd(ended);
    fireEvent.pointerDown(handle, { button: 0, clientY: 50, pointerId: 1 });
    expect(layoutDragging()).toBe(true);
    fireEvent.pointerMove(handle, { clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientY: 40, pointerId: 1 });
    expect(onResize).toHaveBeenCalledWith(-10);
    expect(onResizeEnd).toHaveBeenCalledTimes(1);
    expect(layoutDragging()).toBe(false);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(handle.getAttribute("data-dragging")).toBeNull();
    stop();
  });

  it("ends a drag when it unmounts mid drag", () => {
    const { handle } = setup();
    fireEvent.pointerDown(handle, { button: 0, clientX: 0, pointerId: 1 });
    expect(layoutDragging()).toBe(true);
    cleanup();
    expect(layoutDragging()).toBe(false);
  });

  it("ignores other buttons and moves without a press", () => {
    const { handle, onResize, onResizeStart } = setup();
    fireEvent.pointerDown(handle, { button: 2, clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 20, pointerId: 1 });
    runFrames();
    expect(onResizeStart).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();
  });

  it("moves with the arrow keys, more with Shift", () => {
    const { handle, onResize, onResizeEnd } = setup();
    fireEvent.keyDown(handle, { key: "ArrowRight" });
    fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
    fireEvent.keyDown(handle, { key: "ArrowDown" });
    expect(onResize.mock.calls).toEqual([[10], [-40]]);
    expect(onResizeEnd).toHaveBeenCalledTimes(2);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginLayoutDrag,
  endLayoutDrag,
  layoutDragging,
  onLayoutDragEnd,
} from "@/lib/layout-drag";

afterEach(() => {
  while (layoutDragging()) endLayoutDrag();
});

describe("layout drag", () => {
  it("tells parts a drag runs and calls them once the last one ends", () => {
    const done = vi.fn();
    const stop = onLayoutDragEnd(done);
    expect(layoutDragging()).toBe(false);
    beginLayoutDrag();
    beginLayoutDrag();
    expect(layoutDragging()).toBe(true);
    endLayoutDrag();
    expect(layoutDragging()).toBe(true);
    expect(done).not.toHaveBeenCalled();
    endLayoutDrag();
    expect(layoutDragging()).toBe(false);
    expect(done).toHaveBeenCalledTimes(1);
    stop();
    beginLayoutDrag();
    endLayoutDrag();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("ignores an end with no drag running", () => {
    const done = vi.fn();
    const stop = onLayoutDragEnd(done);
    endLayoutDrag();
    expect(layoutDragging()).toBe(false);
    expect(done).not.toHaveBeenCalled();
    stop();
  });
});

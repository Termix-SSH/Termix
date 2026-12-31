import { describe, expect, it, vi } from "vitest";
import { createDisposerBag } from "@/plugin-host/disposer-bag";

describe("disposer bag", () => {
  it("undoes everything once, newest first, past one that throws", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const order: string[] = [];
    const bag = createDisposerBag("x");
    bag.track(() => order.push("first"));
    bag.onDispose(() => {
      throw new Error("bad");
    });
    bag.track(() => order.push("last"));
    bag.dispose();
    bag.dispose();
    expect(order).toEqual(["last", "first"]);
    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it("forgets what was already undone by hand", () => {
    const undo = vi.fn();
    const bag = createDisposerBag("x");
    bag.track(undo)();
    bag.dispose();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("undoes at once what comes in after it was turned off", () => {
    const bag = createDisposerBag("x");
    bag.dispose();
    const undo = vi.fn();
    bag.track(undo)();
    expect(undo).toHaveBeenCalledTimes(1);
  });
});

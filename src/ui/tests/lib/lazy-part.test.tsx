import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

async function freshModule() {
  vi.resetModules();
  return import("@/lib/lazy-part");
}

function Hello({ name }: { name: string }) {
  return <p>hello {name}</p>;
}

describe("lazyPart", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads on first draw and passes props through", async () => {
    const { lazyPart } = await freshModule();
    const load = vi.fn(async () => Hello);
    const Part = lazyPart(load);
    expect(load).not.toHaveBeenCalled();
    render(<Part name="web" />);
    expect(await screen.findByText("hello web")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("draws at once after preload, with no fallback", async () => {
    const { lazyPart } = await freshModule();
    const load = vi.fn(async () => Hello);
    const Part = lazyPart(load);
    await Part.preload();
    await Part.preload();
    render(<Part name="db" />);
    expect(screen.getByText("hello db")).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed load", async () => {
    const { lazyPart } = await freshModule();
    const load = vi
      .fn<() => Promise<typeof Hello>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(Hello);
    const Part = lazyPart(load);
    await expect(Part.preload()).rejects.toThrow("offline");
    await Part.preload();
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("warmLazyParts", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("loads every part one after another, only after a delay", async () => {
    const { lazyPart, warmLazyParts } = await freshModule();
    const first = vi.fn(async () => Hello);
    const second = vi.fn(async () => Hello);
    lazyPart(first);
    lazyPart(second);
    warmLazyParts();
    warmLazyParts();
    await vi.advanceTimersByTimeAsync(2000);
    expect(first).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1100);
    expect(first).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("takes other loaders too, the given ones first", async () => {
    const { lazyPart, warmFirst, warmLater, warmLazyParts } =
      await freshModule();
    const order: string[] = [];
    lazyPart(async () => {
      order.push("part");
      return Hello;
    });
    warmLater(async () => order.push("later"));
    warmFirst(async () => order.push("first"));
    warmLazyParts([async () => order.push("given")]);
    await vi.advanceTimersByTimeAsync(3500);
    expect(order).toEqual(["given", "first", "part", "later"]);
  });

  it("keeps going when one part fails", async () => {
    const { lazyPart, warmLazyParts } = await freshModule();
    lazyPart(vi.fn(() => Promise.reject(new Error("gone"))));
    const after = vi.fn(async () => Hello);
    lazyPart(after);
    warmLazyParts();
    await vi.advanceTimersByTimeAsync(3500);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the browser asks to save data", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      connection: { saveData: true },
    });
    const { lazyPart, warmLazyParts } = await freshModule();
    const load = vi.fn(async () => Hello);
    lazyPart(load);
    warmLazyParts();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load).not.toHaveBeenCalled();
  });
});

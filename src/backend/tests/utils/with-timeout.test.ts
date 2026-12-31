import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withTimeout } from "../../utils/with-timeout.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("withTimeout", () => {
  it("gives the answer or the error, and keeps no timer", async () => {
    await expect(withTimeout(Promise.resolve(1), 50, "late")).resolves.toBe(1);
    await expect(
      withTimeout(Promise.reject(new Error("no")), 50, "late"),
    ).rejects.toThrow("no");
    await Promise.resolve();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up with the text or the error it was given", async () => {
    const never = new Promise<void>(() => {});
    const byText = expect(withTimeout(never, 50, "late")).rejects.toThrow(
      "late",
    );
    const byError = expect(
      withTimeout(never, 50, () => new TypeError("own")),
    ).rejects.toBeInstanceOf(TypeError);
    vi.advanceTimersByTime(50);
    await Promise.all([byText, byError]);
  });
});

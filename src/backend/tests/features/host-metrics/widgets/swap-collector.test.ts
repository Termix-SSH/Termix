import { describe, expect, it } from "vitest";
import { parseSwapMeminfo } from "../../../../../types/host-metrics/swap.js";

describe("swap collection", () => {
  it("calculates precise byte counts, including sub-MiB usage", () => {
    expect(
      parseSwapMeminfo("SwapTotal: 1048572 kB\nSwapFree: 1048508 kB\n"),
    ).toEqual({
      totalBytes: 1073737728,
      usedBytes: 65536,
      freeBytes: 1073672192,
      percent: (64 / 1048572) * 100,
    });
  });

  it("distinguishes no swap from an unused configured swap", () => {
    expect(parseSwapMeminfo("SwapTotal: 0 kB\nSwapFree: 0 kB")).toEqual({
      totalBytes: 0,
      usedBytes: 0,
      freeBytes: 0,
      percent: null,
    });
    expect(
      parseSwapMeminfo("SwapTotal: 100 kB\nSwapFree: 100 kB").percent,
    ).toBe(0);
    expect(parseSwapMeminfo("SwapTotal: 100 kB\nSwapFree: 0 kB").percent).toBe(
      100,
    );
  });

  it.each([
    "",
    "SwapTotal: 10 kB",
    "SwapTotal: -1 kB\nSwapFree: 0 kB",
    "SwapTotal: 1.5 kB\nSwapFree: 0 kB",
    "SwapTotal: 10 MB\nSwapFree: 0 kB",
    "SwapTotal: 10 kB\nSwapFree: 11 kB",
    "SwapTotal: 9007199254740991 kB\nSwapFree: 0 kB",
    "SwapTotal: 10 kB\nSwapTotal: 20 kB\nSwapFree: 0 kB",
    "SwapTotal: 10 kB\nSwapTotal: invalid\nSwapFree: 0 kB",
    "SwapTotal: 10 kB\nSwapFree: 0 kB\nSwapFree: invalid",
  ])("rejects malformed or inconsistent readings: %s", (text) => {
    expect(() => parseSwapMeminfo(text)).toThrow();
  });
});

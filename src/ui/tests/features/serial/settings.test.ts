import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_LINE_SETTINGS,
  describeLine,
  isBaudRate,
  readLineSettings,
} from "@/types/serial/settings";
import { readRemembered, remember } from "@/features/serial/settings";

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("line settings", () => {
  it("fills in 9600 8N1 and refuses what a port cannot take", () => {
    expect(readLineSettings({})).toEqual(DEFAULT_LINE_SETTINGS);
    expect(readLineSettings({ parity: "even", extra: 1 })).toEqual({
      ...DEFAULT_LINE_SETTINGS,
      parity: "even",
    });
    for (const bad of [
      null,
      "9600",
      { baudRate: 1.5 },
      { dataBits: 4 },
      { stopBits: 3 },
      { parity: "mark" },
      { flowControl: true },
    ]) {
      expect(readLineSettings(bad)).toBeNull();
    }
    expect(isBaudRate(12_000_001)).toBe(false);
  });

  it("writes them the usual way", () => {
    expect(describeLine(DEFAULT_LINE_SETTINGS)).toBe("9600 8N1");
    expect(
      describeLine({
        ...DEFAULT_LINE_SETTINGS,
        baudRate: 1200,
        dataBits: 7,
        parity: "even",
        stopBits: 2,
      }),
    ).toBe("1200 7E2");
  });
});

describe("the last used settings", () => {
  const fresh = {
    line: DEFAULT_LINE_SETTINGS,
    path: "",
    lineEnding: "cr",
    localEcho: false,
  };

  it("start at the defaults and keep each change", () => {
    expect(readRemembered()).toEqual(fresh);
    remember({ path: "COM3" });
    remember({ localEcho: true, lineEnding: "lf" });
    expect(readRemembered()).toEqual({
      ...fresh,
      path: "COM3",
      localEcho: true,
      lineEnding: "lf",
    });
  });

  it("survive damaged or missing storage", () => {
    localStorage.setItem("termix_serial_last", "{oops");
    expect(readRemembered()).toEqual(fresh);
    localStorage.setItem(
      "termix_serial_last",
      JSON.stringify({ line: { baudRate: -1 }, path: 4, lineEnding: "x" }),
    );
    expect(readRemembered()).toEqual(fresh);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(() => remember({ path: "COM4" })).not.toThrow();
  });
});

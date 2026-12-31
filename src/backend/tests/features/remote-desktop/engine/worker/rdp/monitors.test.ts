import { describe, expect, it } from "vitest";
import {
  monitorBounds,
  parseMonitors,
} from "../../../../../../features/remote-desktop/engine/worker/rdp/monitors.js";

const one = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scale: 100,
  primary: true,
};
const left = {
  x: -1280,
  y: 40,
  width: 1280,
  height: 1024,
  scale: 150,
  primary: false,
};
const parse = (list: unknown) => parseMonitors(JSON.stringify(list));

describe("the monitors a page asks for", () => {
  it("are taken as sent, without anything extra", () => {
    expect(parse([one, { ...left, more: 1 }])).toEqual([one, left]);
    expect(monitorBounds([one, left])).toEqual({ width: 3200, height: 1080 });
  });

  it("are back to one with fewer than two", () => {
    expect(parse([])).toEqual([]);
    expect(parse([one])).toEqual([]);
  });

  it.each([
    ["not JSON", "{"],
    ["not a list", "{}"],
    ["five", JSON.stringify(Array(5).fill(one))],
    ["no primary", JSON.stringify([{ ...one, primary: false }, left])],
    ["two primary", JSON.stringify([one, { ...one, x: 1920 }])],
    [
      "a primary somewhere else",
      JSON.stringify([
        { ...one, x: 10 },
        { ...left, x: -1270 },
      ]),
    ],
    ["overlapping", JSON.stringify([one, { ...left, x: -100 }])],
    ["an odd width", JSON.stringify([one, { ...left, width: 1279 }])],
    ["a tiny one", JSON.stringify([one, { ...left, height: 100 }])],
    ["a wild scale", JSON.stringify([one, { ...left, scale: 5000 }])],
    ["text for a number", JSON.stringify([one, { ...left, y: "0" }])],
    ["an empty entry", JSON.stringify([one, null])],
    [
      "too many pixels",
      JSON.stringify([
        { ...one, width: 8192, height: 8192 },
        { ...left, x: -8192, y: 0, width: 8192, height: 8192 },
      ]),
    ],
  ])("are refused when they are %s", (_, value) => {
    expect(parseMonitors(value)).toBeNull();
  });
});

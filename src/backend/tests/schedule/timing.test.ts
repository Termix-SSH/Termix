import { describe, expect, it } from "vitest";
import {
  checkTiming,
  daily,
  nextRun,
  TimingError,
  weekly,
  type Timing,
} from "../../schedule/timing.js";

const zone = "America/Chicago";
const next = (timing: Timing, after: string) =>
  nextRun(timing, new Date(after))?.toISOString();

describe("when a schedule runs next", () => {
  it("keeps the hour of the zone when the clock changes", () => {
    const threeAm = daily({ hour: 3, zone });
    expect(next(threeAm, "2027-03-13T00:00:00Z")).toBe(
      "2027-03-13T09:00:00.000Z",
    );
    expect(next(threeAm, "2027-03-14T00:00:00Z")).toBe(
      "2027-03-14T08:00:00.000Z",
    );
    expect(next(threeAm, "2027-11-07T00:00:00Z")).toBe(
      "2027-11-07T09:00:00.000Z",
    );
  });

  it("runs a skipped time right after the gap", () => {
    expect(
      next(daily({ hour: 2, minute: 30, zone }), "2027-03-14T06:00:00Z"),
    ).toBe("2027-03-14T08:00:00.000Z");
  });

  it("runs a time that comes twice only once", () => {
    const half = daily({ hour: 1, minute: 30, zone });
    expect(next(half, "2027-11-07T05:00:00Z")).toBe("2027-11-07T06:30:00.000Z");
    expect(next(half, "2027-11-07T06:30:00Z")).toBe("2027-11-08T07:30:00.000Z");
    // The same with a list of hours, as a person would mean it.
    expect(next({ cron: "30 1,14 * * *", zone }, "2027-11-07T06:30:00Z")).toBe(
      "2027-11-07T20:30:00.000Z",
    );
  });

  it("picks the days of a weekly schedule in the zone", () => {
    // Sunday evening in Chicago is Monday in UTC.
    expect(next(weekly([0], { hour: 20, zone }), "2027-01-01T00:00:00Z")).toBe(
      "2027-01-04T02:00:00.000Z",
    );
  });

  it("counts an interval from the last time", () => {
    expect(next({ every: 5 }, "2027-01-01T00:00:30Z")).toBe(
      "2027-01-01T00:05:30.000Z",
    );
  });

  it("has one moment only for a single run", () => {
    const at = { at: "2027-01-01T00:00:00Z" };
    expect(next(at, "2026-12-31T00:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
    expect(next(at, "2027-01-01T00:00:00Z")).toBeUndefined();
  });

  it.each<[string, Timing]>([
    ["a zone that does not exist", { cron: "0 3 * * *", zone: "Mars/Base" }],
    ["no cron line", { cron: "hello", zone }],
    ["seconds", { cron: "* * * * * *", zone }],
    ["a day that never comes", { cron: "0 0 30 2 *", zone }],
    ["an interval under a minute", { every: 0.5 }],
    ["no number", { every: Number.NaN }],
    ["no date", { at: "soon" }],
  ])("refuses %s", (_name, timing) => {
    expect(() => {
      checkTiming(timing);
      nextRun(timing, new Date());
    }).toThrow(TimingError);
  });
});

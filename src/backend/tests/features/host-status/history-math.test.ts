import { describe, expect, it } from "vitest";
import {
  applyWindows,
  availability,
  buildSegments,
  dayBars,
  formatPercent,
  outages,
  type HistoryChange,
} from "../../../../types/host-status/history.js";
import {
  maintenanceWindows,
  provideMaintenanceWindows,
} from "../../../hosts/maintenance.js";

const HOUR = 3_600_000;
const change = (
  hour: number,
  state: HistoryChange["state"],
  down?: number,
): HistoryChange => ({ at: hour * HOUR, state, down });

describe("segments and percent", () => {
  it("counts a state until the next change", () => {
    const segments = buildSegments(
      [change(0, "online"), change(6, "offline"), change(8, "online")],
      0,
      10 * HOUR,
    );
    expect(availability(segments, 0, 10 * HOUR).percent).toBe(80);
  });

  it("takes the state at the start from the change before it", () => {
    const segments = buildSegments([change(1, "offline")], 5 * HOUR, 7 * HOUR);
    expect(segments).toEqual([
      { from: 5 * HOUR, to: 7 * HOUR, state: "offline" },
    ]);
  });

  it("leaves out time off, paused, in maintenance and before the first check", () => {
    const segments = applyWindows(
      buildSegments(
        [
          change(2, "online"),
          change(3, "off"),
          change(5, "offline"),
          change(6, "paused"),
          change(8, "offline"),
          change(10, "online"),
        ],
        0,
        12 * HOUR,
      ),
      [{ from: 8 * HOUR, to: 9 * HOUR }],
    );
    const result = availability(segments, 0, 12 * HOUR);
    // up 2-3 and 10-12, down 5-6 and 9-10
    expect(result).toMatchObject({ upMs: 3 * HOUR, downMs: 2 * HOUR });
    expect(result.percent).toBe(60);
    expect(segments.map((s) => s.state)).toContain("maintenance");
  });

  it("is null when nothing was measured", () => {
    expect(availability([], 0, HOUR).percent).toBeNull();
    expect(formatPercent(null)).toBe("-");
  });

  it("weighs a flapping stretch by its share of down time", () => {
    const segments = buildSegments(
      [change(0, "flapping", 0.25), change(4, "online")],
      0,
      8 * HOUR,
    );
    expect(availability(segments, 0, 8 * HOUR).percent).toBe(87.5);
  });

  it("never rounds a short outage up to 100%", () => {
    expect(formatPercent(99.99999)).toBe("99.99%");
    expect(formatPercent(100)).toBe("100%");
    expect(formatPercent(60)).toBe("60.00%");
  });
});

describe("outages", () => {
  it("lists them newest first and joins one split by a pause", () => {
    const segments = buildSegments(
      [
        change(0, "online"),
        change(1, "offline"),
        change(2, "online"),
        change(3, "offline"),
        change(4, "paused"),
        change(6, "offline"),
        change(7, "online"),
      ],
      0,
      8 * HOUR,
    );
    expect(outages(segments)).toEqual([
      { from: 3 * HOUR, to: 7 * HOUR, ms: 2 * HOUR, unstable: false },
      { from: HOUR, to: 2 * HOUR, ms: HOUR, unstable: false },
    ]);
  });

  it("leaves the end open while the host is still down", () => {
    const segments = buildSegments(
      [change(0, "online"), change(1, "offline")],
      0,
      3 * HOUR,
    );
    expect(outages(segments)[0].to).toBeNull();
  });
});

describe("days", () => {
  // Built from local parts, so this holds in any zone the tests run in.
  const local = (month: number, day: number, hour = 0) =>
    new Date(2026, month - 1, day, hour).getTime();

  it("cuts at local midnight, also on a day the clocks change", () => {
    const now = local(11, 3);
    const days = dayBars(
      [{ from: local(10, 30), to: now, state: "online" }],
      3,
      now,
    );
    expect(days.map((day) => day.start)).toEqual([
      local(11, 1),
      local(11, 2),
      local(11, 3),
    ]);
    // In the US the clocks go back on November 1, so that day has 25 hours.
    expect(days[0].upMs).toBe(local(11, 2) - local(11, 1));
    expect(days[1].upMs).toBe(local(11, 3) - local(11, 2));
    expect(days[2].percent).toBeNull();
  });

  it("splits a day between up, down and maintenance", () => {
    const [day] = dayBars(
      [
        { from: local(12, 1), to: local(12, 1, 6), state: "online" },
        { from: local(12, 1, 6), to: local(12, 1, 8), state: "offline" },
        { from: local(12, 1, 8), to: local(12, 1, 9), state: "maintenance" },
      ],
      1,
      local(12, 1, 12),
    );
    expect(day).toMatchObject({
      percent: 75,
      maintenanceMs: HOUR,
      downMs: 2 * HOUR,
    });
  });
});

describe("maintenance hook", () => {
  it("collects the windows of every source until it is taken back", async () => {
    const only = (id: number, from: number) =>
      provideMaintenanceWindows(async (hostIds) =>
        hostIds.includes(id) ? new Map([[id, [{ from, to: 9 }]]]) : new Map(),
      );
    const stops = [only(1, 1), only(1, 2)];
    expect(await maintenanceWindows([1, 2], 0, 10)).toEqual(
      new Map([
        [
          1,
          [
            { from: 1, to: 9 },
            { from: 2, to: 9 },
          ],
        ],
      ]),
    );
    expect((await maintenanceWindows([2], 0, 10)).size).toBe(0);
    stops.forEach((stop) => stop());
    expect((await maintenanceWindows([1], 0, 10)).size).toBe(0);
  });
});

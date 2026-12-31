import { describe, expect, it } from "vitest";
import {
  advanceFollowup,
  followupStep,
  routeAlert,
  summaryDue,
  type Followup,
  type RouteInput,
} from "../../../features/alerts/routing.js";
import {
  windowOccurrences,
  inWindow,
} from "../../../features/alerts/windows.js";
import type {
  SummarySettings,
  WeeklyWindow,
} from "../../../../types/alerts/types.js";

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
// A Wednesday at noon UTC.
const NOON = Date.parse("2027-01-13T12:00:00Z");

const quietNow: WeeklyWindow = {
  days: EVERY_DAY,
  from: "11:00",
  to: "13:00",
  zone: "UTC",
};

const daily: SummarySettings = {
  every: "daily",
  day: 1,
  time: "08:00",
  zone: "UTC",
  urgent: true,
  sendEmpty: false,
};

const plain = { id: 1, quiet: null, summary: null };
const quiet = { id: 2, quiet: quietNow, summary: null };
const digest = { id: 3, quiet: null, summary: daily };
const lateDigest = { id: 4, quiet: null, summary: { ...daily, urgent: false } };
const both = { id: 5, quiet: quietNow, summary: daily };

interface Case {
  name: string;
  input: Partial<RouteInput>;
  send?: number[];
  quiet?: number[];
  summary?: number[];
}

const cases: Case[] = [
  { name: "a plain channel sends", input: { channels: [plain] }, send: [1] },
  {
    name: "maintenance beats everything, even critical",
    input: {
      muted: true,
      severity: "critical",
      channels: [plain, quiet, digest],
    },
  },
  {
    name: "quiet hours hold a warning",
    input: { channels: [quiet] },
    quiet: [2],
  },
  {
    name: "quiet hours let a critical one through",
    input: { severity: "critical", channels: [quiet] },
    send: [2],
  },
  {
    name: "a summary channel keeps a warning",
    input: { channels: [digest] },
    summary: [3],
  },
  {
    name: "a summary channel still sends critical right away",
    input: { severity: "critical", channels: [digest] },
    send: [3],
  },
  {
    name: "unless the channel wants those in the summary too",
    input: { severity: "critical", channels: [lateDigest] },
    summary: [4],
  },
  {
    name: "quiet hours come before the summary",
    input: { channels: [both] },
    quiet: [5],
  },
  {
    name: "critical passes both",
    input: { severity: "critical", channels: [both] },
    send: [5],
  },
  {
    name: "each channel is judged on its own",
    input: { channels: [plain, quiet, digest] },
    send: [1],
    quiet: [2],
    summary: [3],
  },
  {
    name: "a repeat skips the summary, nobody has seen the alert",
    input: { step: "repeat", channels: [digest] },
    send: [3],
  },
  {
    name: "a repeat still waits out quiet hours",
    input: { step: "repeat", channels: [quiet] },
    quiet: [2],
  },
  {
    name: "a repeat of a muted host sends nothing",
    input: { step: "escalate", muted: true, channels: [plain] },
  },
];

describe("routeAlert", () => {
  it.each(cases)("$name", ({ input, ...want }) => {
    const route = routeAlert({
      now: NOON,
      step: "new",
      severity: "warning",
      muted: false,
      channels: [],
      ...input,
    });
    expect(route.send).toEqual(want.send ?? []);
    expect(route.quiet).toEqual(want.quiet ?? []);
    expect(route.summary).toEqual(want.summary ?? []);
    expect(route.muted).toBe(!!input.muted);
  });

  const followups = (rules: RouteInput["rules"], channels = [plain, quiet]) =>
    routeAlert({
      now: NOON,
      step: "new",
      severity: "warning",
      muted: false,
      channels,
      rules,
    }).followups;

  it("repeats what was sent now or waits out quiet hours", () => {
    const rule = {
      channelIds: [1, 2],
      repeatMinutes: 15,
      repeatCount: 2,
      escalateChannelId: 9,
    };
    expect(followups([rule])).toEqual([
      {
        channelIds: [1, 2],
        escalateChannelId: 9,
        everyMinutes: 15,
        remaining: 2,
      },
    ]);
    expect(followups([{ ...rule, channelIds: [2] }])).toMatchObject([
      { channelIds: [2] },
    ]);
    expect(followups([{ ...rule, repeatMinutes: 0 }])).toEqual([]);
    expect(
      followups([{ ...rule, repeatCount: 0, escalateChannelId: null }]),
    ).toEqual([]);
  });
});

describe("advanceFollowup", () => {
  const start: Followup = {
    channelIds: [1],
    escalateChannelId: 2,
    everyMinutes: 30,
    remaining: 2,
  };
  const open = {
    muted: false,
    send: [1],
    quiet: [],
    summary: [],
    followups: [],
  };

  it("counts down, then escalates once, then stops", () => {
    const first = advanceFollowup(start, open, NOON);
    expect(first.send).toEqual([1]);
    expect(first.next).toMatchObject({
      remaining: 1,
      nextAt: NOON + 30 * 60_000,
    });
    const second = advanceFollowup(first.next!, open, NOON);
    expect(followupStep(second.next!)).toBe("escalate");
    const last = advanceFollowup(second.next!, { ...open, send: [2] }, NOON);
    expect(last).toEqual({ send: [2], next: null });
  });

  it("ends without an escalation channel", () => {
    const one = { ...start, remaining: 1, escalateChannelId: null };
    expect(advanceFollowup(one, open, NOON).next).toBeNull();
    expect(followupStep({ ...one, remaining: 0 })).toBeNull();
    expect(advanceFollowup({ ...one, remaining: 0 }, open, NOON)).toEqual({
      send: [],
      next: null,
    });
  });

  it("looks again soon while muted or quiet, without using a repeat", () => {
    for (const held of [
      { ...open, muted: true, send: [] },
      { ...open, send: [], quiet: [1] },
    ]) {
      const result = advanceFollowup(start, held, NOON);
      expect(result.send).toEqual([]);
      expect(result.next).toMatchObject({
        remaining: 2,
        nextAt: NOON + 5 * 60_000,
      });
    }
  });
});

describe("daylight saving", () => {
  const zone = "America/Chicago";
  const spans = (from: string, window: WeeklyWindow) =>
    windowOccurrences(
      window,
      Date.parse(from),
      Date.parse(from) + 36 * 3_600_000,
    ).map((entry) => [
      new Date(entry.from).toISOString(),
      new Date(entry.to).toISOString(),
    ]);

  it("keeps a window on the wall clock as the zone changes", () => {
    const night = { days: [6], from: "22:00", to: "07:00", zone };
    // Clocks go forward overnight, so it lasts 8 hours.
    expect(spans("2027-03-13T00:00:00Z", night)).toEqual([
      ["2027-03-14T04:00:00.000Z", "2027-03-14T12:00:00.000Z"],
    ]);
    // And back, so it lasts 10.
    expect(spans("2027-11-06T00:00:00Z", night)).toEqual([
      ["2027-11-07T03:00:00.000Z", "2027-11-07T13:00:00.000Z"],
    ]);
  });

  it("handles a start that does not exist and an hour that happens twice", () => {
    const early = { days: [0], from: "02:00", to: "04:00", zone };
    expect(spans("2027-03-14T00:00:00Z", early)).toEqual([
      ["2027-03-14T08:00:00.000Z", "2027-03-14T09:00:00.000Z"],
    ]);
    const twice = { days: [0], from: "01:00", to: "02:00", zone };
    expect(spans("2027-11-07T00:00:00Z", twice)).toEqual([
      ["2027-11-07T06:00:00.000Z", "2027-11-07T08:00:00.000Z"],
    ]);
    expect(inWindow(twice, Date.parse("2027-11-07T07:30:00Z"))).toBe(true);
    expect(inWindow(twice, Date.parse("2027-11-07T08:00:00Z"))).toBe(false);
  });

  it("ends an hour after a start the clocks skipped", () => {
    // 02:00 to 03:00 does not exist that night, so it runs from 3 to 4.
    const skipped = { days: [0], from: "02:00", to: "03:00", zone };
    expect(spans("2027-03-14T00:00:00Z", skipped)).toEqual([
      ["2027-03-14T08:00:00.000Z", "2027-03-14T09:00:00.000Z"],
    ]);
    expect(inWindow(skipped, Date.parse("2027-03-14T20:00:00Z"))).toBe(false);
  });

  it("sends the daily summary at the same local time after the change", () => {
    const summary = { ...daily, zone };
    const since = Date.parse("2027-03-13T14:00:00Z");
    expect(summaryDue(summary, since, Date.parse("2027-03-14T12:59:00Z"))).toBe(
      false,
    );
    expect(summaryDue(summary, since, Date.parse("2027-03-14T13:00:00Z"))).toBe(
      true,
    );
  });

  it("sends a weekly summary on its day only", () => {
    const weekly = { ...daily, every: "weekly" as const, day: 1 };
    expect(summaryDue(weekly, NOON, Date.parse("2027-01-17T23:00:00Z"))).toBe(
      false,
    );
    expect(summaryDue(weekly, NOON, Date.parse("2027-01-18T08:00:00Z"))).toBe(
      true,
    );
  });
});

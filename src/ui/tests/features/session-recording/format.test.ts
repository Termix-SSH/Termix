import { describe, expect, it } from "vitest";
import {
  clock,
  readTime,
  recordingTitle,
  typeName,
} from "@/features/session-recording/format";
import { recording } from "./sample";

describe("how recordings are written out", () => {
  it("counts a length up to hours", () => {
    expect([clock(-5), clock(65_400), clock(3_725_000)]).toEqual([
      "0:00",
      "1:05",
      "1:02:05",
    ]);
  });

  it("reads the time in a link", () => {
    expect(
      ["90", "1:30", "1:02:03", "1h2m3s", "2m", "", "x", "-1"].map(readTime),
    ).toEqual([90, 90, 3723, 3723, 120, null, null, null]);
  });

  it("names a recording and its type", () => {
    expect(recordingTitle(recording())).toBe("web-1 2026-12-22 14:05");
    expect(recordingTitle(recording({ target: null, startedAt: "x" }))).toBe(
      "#7",
    );
    expect(typeName("ssh", (key) => key)).toBe("SSH");
    expect(typeName("spice", (key) => key)).toBe("SPICE");
    expect(typeName("local", (key) => key)).toMatch(/type\.local$/);
  });
});

import { describe, expect, it } from "vitest";
import {
  certificateStage,
  isLaterStage,
} from "../../../../types/certificate-expiry.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 1);
/** A certificate that lives `life` days and has `left` of them to go. */
const stage = (life: number, left: number) =>
  certificateStage(NOW - (life - left) * DAY, NOW + left * DAY, NOW);

describe("when a certificate is worth a warning", () => {
  it.each([
    [365, 14, "fine"],
    [365, 13.9, "soon"],
    [365, 3, "last"],
    [90, 14, "fine"],
    [90, 13, "soon"],
    // A quarter of a short life is less than 14 days.
    [30, 7.5, "fine"],
    [30, 7, "soon"],
    [30, 2, "last"],
    [6, 2, "fine"],
    [6, 1, "soon"],
    [365, 0, "over"],
    [6, -1, "over"],
  ])("of %i days with %s left is %s", (life, left, expected) => {
    expect(stage(life, left)).toBe(expected);
  });

  it("counts 14 days when the start is not known", () => {
    expect(certificateStage(NaN, NOW + 10 * DAY, NOW)).toBe("soon");
    expect(certificateStage(NaN, NOW + 20 * DAY, NOW)).toBe("fine");
  });

  it("says nothing about a date it cannot read", () => {
    expect(certificateStage(NOW, NaN, NOW)).toBe("fine");
  });

  it("only moves on to a later stage", () => {
    expect(isLaterStage("soon", undefined)).toBe(true);
    expect(isLaterStage("last", "soon")).toBe(true);
    expect(isLaterStage("soon", "last")).toBe(false);
    expect(isLaterStage("over", "over")).toBe(false);
  });
});

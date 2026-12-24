import { describe, expect, it } from "vitest";
import { matchesCategory } from "../../../../types/alerts/types.js";

describe("alert rule patterns with many stars", () => {
  it("answers at once", () => {
    const start = performance.now();
    expect(matchesCategory(`${"*".repeat(9)}~`, "docker.stopped")).toBe(false);
    expect(matchesCategory(`${"*".repeat(127)}~`, "a".repeat(128))).toBe(false);
    expect(matchesCategory(`${"*a".repeat(63)}~`, "a".repeat(128))).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
  });

  it("still matches stars anywhere", () => {
    expect(matchesCategory("*.stopped", "docker.stopped")).toBe(true);
    expect(matchesCategory("d*.st*d", "docker.stopped")).toBe(true);
    expect(matchesCategory("ab*ba", "aba")).toBe(false);
    expect(matchesCategory("DOCKER.*", "docker.stopped")).toBe(true);
    expect(matchesCategory("a.c", "abc")).toBe(false);
  });
});

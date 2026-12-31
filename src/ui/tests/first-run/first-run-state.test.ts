import { describe, expect, it } from "vitest";
import { neverRan, shouldShowFirstRun } from "@/first-run/first-run-state";
import type { UiOnboardingState } from "@/types/ui-preferences";

const fresh: UiOnboardingState = {
  seen: {},
  completedAt: null,
  skipped: false,
  baselinePending: false,
};
const base = {
  state: fresh,
  justCreated: false,
  localDesktop: false,
  hostCount: null as number | null,
  borrowed: false,
};

describe("first run", () => {
  it("shows right after the account was made", () => {
    expect(shouldShowFirstRun({ ...base, justCreated: true })).toBe(true);
  });

  it("shows on an empty desktop app", () => {
    expect(
      shouldShowFirstRun({ ...base, localDesktop: true, hostCount: 0 }),
    ).toBe(true);
    expect(
      shouldShowFirstRun({ ...base, localDesktop: true, hostCount: 2 }),
    ).toBe(false);
    expect(shouldShowFirstRun({ ...base, localDesktop: true })).toBe(false);
  });

  it("never shows to updated installs or borrowed windows", () => {
    const updated = { ...fresh, seen: { "classic-layout.layout": 1 } };
    expect(
      shouldShowFirstRun({ ...base, state: updated, justCreated: true }),
    ).toBe(false);
    expect(
      shouldShowFirstRun({
        ...base,
        state: { ...fresh, completedAt: "x" },
        justCreated: true,
      }),
    ).toBe(false);
    expect(
      shouldShowFirstRun({ ...base, justCreated: true, borrowed: true }),
    ).toBe(false);
    expect(neverRan(undefined)).toBe(false);
    expect(shouldShowFirstRun({ ...base })).toBe(false);
  });
});

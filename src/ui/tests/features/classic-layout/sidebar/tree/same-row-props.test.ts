import { describe, expect, it } from "vitest";
import { sameRowProps } from "@/features/classic-layout/sidebar/tree/same-row-props";

describe("sameRowProps", () => {
  const host = { id: "1" };

  it("treats new callbacks as the same row", () => {
    expect(
      sameRowProps(
        { host, selected: false, onDelete: () => 1 },
        { host, selected: false, onDelete: () => 2 },
      ),
    ).toBe(true);
  });

  it("redraws when a value changes", () => {
    expect(
      sameRowProps({ host, selected: false }, { host, selected: true }),
    ).toBe(false);
    expect(sameRowProps({ host }, { host: { id: "1" } })).toBe(false);
  });

  it("redraws when a callback comes or goes", () => {
    expect(
      sameRowProps(
        { host, onShareHost: () => 1 },
        { host, onShareHost: undefined },
      ),
    ).toBe(false);
    expect(sameRowProps({ host }, { host, onToggleExpand: () => 1 })).toBe(
      false,
    );
  });
});

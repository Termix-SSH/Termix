import { describe, expect, it } from "vitest";
import { fixedShortcuts } from "@/settings/you/fixed-shortcuts";

describe("fixedShortcuts", () => {
  it("lists the shell's own keys, tab jumps included", () => {
    const ids = fixedShortcuts().map((entry) => entry.labelKey);
    expect(ids).toContain("jumpTab");
    expect(new Set(ids).size).toBe(ids.length);
  });
});

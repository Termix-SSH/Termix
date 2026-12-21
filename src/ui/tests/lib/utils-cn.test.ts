import { describe, expect, it } from "vitest";
import { cn } from "@/lib/utils";

describe("cn", () => {
  it("keeps a token text size next to a text color", () => {
    expect(cn("text-small text-fg")).toBe("text-small text-fg");
    expect(cn("text-normal text-small")).toBe("text-small");
  });

  it("merges token sizes, corners and shadows", () => {
    expect(cn("h-control h-row")).toBe("h-row");
    expect(cn("rounded-control rounded-card")).toBe("rounded-card");
    expect(cn("shadow-menu shadow-dialog")).toBe("shadow-dialog");
    expect(cn("font-normal font-strong")).toBe("font-strong");
  });

  it("lets a token width replace w-full", () => {
    expect(cn("w-full", "w-compact-list")).toBe("w-compact-list");
    expect(cn("w-full", "w-short-field")).toBe("w-short-field");
  });

  it("lets border-0 undo the one line utilities", () => {
    expect(cn("line-box bg-content", "border-0")).toBe("bg-content border-0");
    expect(cn("line-t", "border-t-0")).toBe("border-t-0");
    expect(cn("line-box line-t")).toBe("line-box line-t");
  });
});

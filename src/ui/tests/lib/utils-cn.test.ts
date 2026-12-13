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
});

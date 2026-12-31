import { beforeEach, describe, expect, it } from "vitest";
import { applyUiFont } from "@/theme/saved-choices";

describe("applyUiFont", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.removeProperty("--font-ui");
  });

  it("keeps the choice but leaves the font to the theme tokens", () => {
    document.documentElement.style.setProperty("--font-ui", "serif");
    applyUiFont("system-sans");

    expect(document.documentElement.style.getPropertyValue("--font-ui")).toBe(
      "",
    );
    expect(localStorage.getItem("termix-ui-font")).toBe("system-sans");
  });

  it("falls back to JetBrains Mono for an unknown stored value", () => {
    applyUiFont("unknown" as never);

    expect(localStorage.getItem("termix-ui-font")).toBe("jetbrains-mono");
  });
});

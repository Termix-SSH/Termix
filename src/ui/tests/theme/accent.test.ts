import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  ACCENT_KEY,
  ACCENT_SWATCHES,
  accentTokens,
  cleanAccent,
  getAccent,
  readableOn,
  setAccent,
  useAccent,
} from "@/theme/accent";
import { contrastRatio } from "@/theme/contrast";
import { brandMarkSvg, brandMarkUrl } from "@/theme/brand-mark";

afterEach(() => {
  setAccent(null, true);
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("accent color", () => {
  it("takes only #rrggbb colors", () => {
    expect(cleanAccent("#ABCDEF")).toBe("#abcdef");
    expect(cleanAccent("#abc")).toBe("#aabbcc");
    expect(cleanAccent("#11223344")).toBeNull();
    expect(cleanAccent("red")).toBeNull();
    expect(cleanAccent("#123456; } body {")).toBeNull();
    expect(cleanAccent(null)).toBeNull();
  });

  it("draws marks that show on every swatch", () => {
    for (const color of ACCENT_SWATCHES) {
      expect(contrastRatio(color, readableOn(color))).toBeGreaterThanOrEqual(3);
    }
    expect(readableOn("#ffff00")).toBe("#000000");
    expect(readableOn("#000080")).toBe("#ffffff");
  });

  it("sets the accent, its marks and the focus ring, or nothing", () => {
    expect(accentTokens("#e5484d", "#1e1f22")).toEqual({
      accent: "#e5484d",
      "accent-fg": "#ffffff",
      focus: "#e5484d",
    });
    expect(accentTokens(null, "#1e1f22")).toEqual({});
    expect(accentTokens("nope", "#1e1f22")).toEqual({});
  });

  it("keeps the theme's focus ring under an accent too faint to see", () => {
    expect(accentTokens("#fafafa", "#ffffff")).toEqual({
      accent: "#fafafa",
      "accent-fg": "#000000",
    });
    expect(accentTokens("#202124", "#1e1f22").focus).toBeUndefined();
    for (const color of ACCENT_SWATCHES)
      for (const page of ["#1e1f22", "#ffffff"])
        expect(accentTokens(color, page).focus).toBe(color);
  });

  it("keeps the pick in this browser only when asked", () => {
    setAccent("#2da44e");
    expect(getAccent()).toBe("#2da44e");
    expect(localStorage.getItem(ACCENT_KEY)).toBeNull();
    setAccent("#14a3a3", true);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#14a3a3");
    setAccent(null, true);
    expect(localStorage.getItem(ACCENT_KEY)).toBeNull();
    expect(getAccent()).toBeNull();
  });

  it("tells hooks when the accent changes", () => {
    const { result } = renderHook(() => useAccent());
    expect(result.current).toBeNull();
    act(() => setAccent("#a855f7"));
    expect(result.current).toBe("#a855f7");
  });

  it("still shows the accent when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    setAccent("#6d5bd0", true);
    expect(getAccent()).toBe("#6d5bd0");
  });
});

describe("brand mark", () => {
  it("draws the mark rounded in the accent, square for app icons", () => {
    const svg = brandMarkSvg({ bg: "#1e1f22", accent: "#e5484d" });
    expect(svg).toContain('rx="225"');
    expect(svg.match(/#e5484d/g)).toHaveLength(2);
    expect(brandMarkSvg({ bg: "#000", accent: "#fff", radius: 0 })).not.toMatch(
      /width="1024" height="1024" rx/,
    );
    const url = brandMarkUrl("#1e1f22", "#e5484d");
    expect(url.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(url)).toContain("#e5484d");
  });
});

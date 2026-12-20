import { describe, expect, it } from "vitest";
import {
  getGuacamoleDisplaySize,
  isSmallChange,
  readConfiguredDimension,
} from "@/features/remote-desktop/guacamole-display-size";

describe("getGuacamoleDisplaySize", () => {
  it("requests native pixels and matching DPI for HiDPI RDP", () => {
    expect(getGuacamoleDisplaySize(1280, 720, "rdp", 2)).toEqual({
      width: 2560,
      height: 1440,
      dpi: 192,
      pixelRatio: 2,
    });
  });

  it("sends a configured RDP DPI as entered, at CSS pixels", () => {
    expect(getGuacamoleDisplaySize(1000, 600, "rdp", 2, 192)).toEqual({
      width: 1000,
      height: 600,
      dpi: 192,
      pixelRatio: 1,
    });
  });

  it("does not multiply a configured resolution on HiDPI screens", () => {
    expect(
      getGuacamoleDisplaySize(1920, 1080, "rdp", 2, undefined, true),
    ).toEqual({ width: 1920, height: 1080, dpi: 96, pixelRatio: 1 });
  });

  it("leaves non-RDP protocols at CSS-pixel dimensions", () => {
    expect(getGuacamoleDisplaySize(1280, 720, "vnc", 2)).toEqual({
      width: 1280,
      height: 720,
      pixelRatio: 1,
    });
  });

  it("caps pathological pixel ratios to protect remote session size", () => {
    expect(getGuacamoleDisplaySize(400, 800, "rdp", 4)).toEqual({
      width: 1200,
      height: 2400,
      dpi: 288,
      pixelRatio: 3,
    });
  });

  it("uses a configured resolution in place of the container size", () => {
    expect(
      getGuacamoleDisplaySize(800, 600, "rdp", 1, undefined),
    ).toMatchObject({ width: 800, height: 600 });
    expect(
      getGuacamoleDisplaySize(1920, 1080, "rdp", 1, undefined),
    ).toMatchObject({ width: 1920, height: 1080 });
  });

  it("rounds odd RDP widths down to even and clamps to RDP monitor bounds", () => {
    expect(getGuacamoleDisplaySize(1281, 721, "rdp", 1)).toEqual({
      width: 1280,
      height: 721,
      dpi: 96,
      pixelRatio: 1,
    });
    expect(getGuacamoleDisplaySize(100, 100, "rdp", 1)).toEqual({
      width: 200,
      height: 200,
      dpi: 96,
      pixelRatio: 1,
    });
    expect(getGuacamoleDisplaySize(9000, 9000, "rdp", 1)).toEqual({
      width: 8192,
      height: 8192,
      dpi: 96,
      pixelRatio: 1,
    });
    // Non-RDP protocols keep odd widths untouched.
    expect(getGuacamoleDisplaySize(1281, 721, "vnc", 1)).toEqual({
      width: 1281,
      height: 721,
      pixelRatio: 1,
    });
  });
});

describe("readConfiguredDimension", () => {
  it("accepts the strings the host editor stores", () => {
    expect(readConfiguredDimension("1920")).toBe(1920);
    expect(readConfiguredDimension(1080)).toBe(1080);
  });

  it("treats an unset or unusable value as 'follow the container'", () => {
    expect(readConfiguredDimension("")).toBeUndefined();
    expect(readConfiguredDimension(undefined)).toBeUndefined();
    expect(readConfiguredDimension(null)).toBeUndefined();
    expect(readConfiguredDimension("auto")).toBeUndefined();
    expect(readConfiguredDimension("0")).toBeUndefined();
    expect(readConfiguredDimension("-1080")).toBeUndefined();
  });
});

describe("isSmallChange", () => {
  const size = (width: number, height: number, pixelRatio = 1) => ({
    width,
    height,
    pixelRatio,
  });

  it("sends the first size", () => {
    expect(isSmallChange(null, size(1000, 800))).toBe(false);
  });

  it("ignores a scrollbar's worth of change", () => {
    expect(isSmallChange(size(1000, 800), size(983, 800))).toBe(true);
    expect(isSmallChange(size(2000, 1600), size(1966, 1600, 2))).toBe(true);
  });

  it("sends a real resize", () => {
    expect(isSmallChange(size(1000, 800), size(1200, 800))).toBe(false);
  });
});

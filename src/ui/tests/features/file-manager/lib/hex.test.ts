import { describe, expect, it } from "vitest";
import {
  asciiChar,
  fromBase64,
  looksBinary,
  offsetText,
  parseHexBytes,
  parseOffset,
  rowAtScroll,
  toBase64,
} from "@/features/file-manager/lib/hex";

describe("hex helpers", () => {
  it("reads offsets in both forms", () => {
    expect(parseOffset("1024")).toBe(1024);
    expect(parseOffset("0x400")).toBe(1024);
    expect(parseOffset("5 368 709 120")).toBe(5368709120);
    for (const bad of ["", "x", "-1", "0x", "1.5"]) {
      expect(parseOffset(bad)).toBeNull();
    }
  });

  it("reads bytes to search for", () => {
    expect([...parseHexBytes("de ad BE:ef")!]).toEqual([222, 173, 190, 239]);
    expect([...parseHexBytes("0x00 0xff")!]).toEqual([0, 255]);
    expect(parseHexBytes("abc")).toBeNull();
    expect(parseHexBytes("zz")).toBeNull();
    expect(parseHexBytes("")).toBeNull();
  });

  it("goes through base64 and back", () => {
    const bytes = new Uint8Array([0, 1, 250, 255]);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });

  it("tells binary from text", () => {
    const text = (value: string) => new TextEncoder().encode(value);
    expect(looksBinary(text("plain\ttext\r\nwith é and \x1b[0m"))).toBe(false);
    expect(looksBinary(new Uint8Array([0x7f, 69, 76, 70, 2, 1, 1, 0]))).toBe(
      true,
    );
    expect(looksBinary(new Uint8Array([0xff, 0xfe, 97, 0, 98, 0]))).toBe(false);
    expect(looksBinary(new Uint8Array([1, 2, 3, 65]))).toBe(true);
    expect(looksBinary(new Uint8Array())).toBe(false);
  });

  it("formats offsets and the text column", () => {
    expect(offsetText(16, 100)).toBe("00000010");
    expect(offsetText(0, 2 ** 36)).toBe("000000000");
    expect(asciiChar(65)).toBe("A");
    expect(asciiChar(10)).toBe(".");
  });

  it("maps a squeezed scroll area onto every row", () => {
    expect(rowAtScroll(0, 1000, 5_000_000)).toBe(0);
    expect(rowAtScroll(500, 1000, 5_000_000)).toBe(2_500_000);
    expect(rowAtScroll(2000, 1000, 5_000_000)).toBe(5_000_000);
    expect(rowAtScroll(10, 0, 5)).toBe(0);
  });
});

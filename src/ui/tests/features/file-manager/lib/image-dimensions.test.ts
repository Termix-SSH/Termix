import { describe, expect, it } from "vitest";
import { imageDimensions } from "@/features/file-manager/lib/image-dimensions";

function bytes(
  length: number,
  fill: (view: DataView, raw: Uint8Array) => void,
) {
  const raw = new Uint8Array(length);
  fill(new DataView(raw.buffer), raw);
  return raw;
}

const text = (raw: Uint8Array, at: number, value: string) =>
  raw.set(
    [...value].map((c) => c.charCodeAt(0)),
    at,
  );

const webp = (chunk: string, fill: (view: DataView) => void) =>
  bytes(32, (view, raw) => {
    text(raw, 0, "RIFF");
    text(raw, 8, "WEBP");
    text(raw, 12, chunk);
    fill(view);
  });

describe("imageDimensions", () => {
  it("reads a PNG header", () => {
    const png = bytes(24, (view, raw) => {
      text(raw, 1, "PNG");
      view.setUint32(16, 40000);
      view.setUint32(20, 30000);
    });
    expect(imageDimensions(png)).toEqual({ width: 40000, height: 30000 });
  });

  it("takes the bigger of a GIF's screen and first frame", () => {
    const gif = bytes(40, (view, raw) => {
      text(raw, 0, "GIF89a");
      view.setUint16(6, 10, true);
      view.setUint16(8, 10, true);
      // A comment, then the frame.
      raw.set([0x21, 0xfe, 2, 65, 66, 0, 0x2c], 13);
      view.setUint16(24, 5000, true);
      view.setUint16(26, 8, true);
    });
    expect(imageDimensions(gif)).toEqual({ width: 5000, height: 10 });
  });

  it("reads both kinds of BMP header", () => {
    const top = bytes(30, (view, raw) => {
      text(raw, 0, "BM");
      view.setUint32(14, 40, true);
      view.setInt32(18, 640, true);
      view.setInt32(22, -480, true);
    });
    const old = bytes(30, (view, raw) => {
      text(raw, 0, "BM");
      view.setUint32(14, 12, true);
      view.setUint16(18, 32, true);
      view.setUint16(20, 16, true);
    });
    expect(imageDimensions(top)).toEqual({ width: 640, height: 480 });
    expect(imageDimensions(old)).toEqual({ width: 32, height: 16 });
  });

  it("reads the three kinds of WebP", () => {
    const lossy = webp("VP8 ", (view) => {
      view.setUint16(26, 300, true);
      view.setUint16(28, 200, true);
    });
    const lossless = webp("VP8L", (view) =>
      view.setUint32(21, 299 | (199 << 14), true),
    );
    const extended = webp("VP8X", (view) => {
      view.setUint16(24, 299, true);
      view.setUint16(27, 199, true);
    });
    for (const file of [lossy, lossless, extended])
      expect(imageDimensions(file)).toEqual({ width: 300, height: 200 });
  });

  it("finds the frame header of a JPEG behind other segments", () => {
    const jpeg = bytes(40, (view, raw) => {
      raw.set([0xff, 0xd8, 0xff, 0xe1]);
      view.setUint16(4, 8);
      raw.set([0xff, 0xc2], 12);
      view.setUint16(17, 3000);
      view.setUint16(19, 4000);
    });
    expect(imageDimensions(jpeg)).toEqual({ width: 4000, height: 3000 });
  });

  it("says nothing about other files and cut off headers", () => {
    expect(imageDimensions(new TextEncoder().encode("<svg/>"))).toBeNull();
    expect(imageDimensions(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
    expect(imageDimensions(new Uint8Array([0x89, 80, 78, 71]))).toBeNull();
    expect(imageDimensions(new Uint8Array())).toBeNull();
  });
});

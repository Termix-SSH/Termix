/**
 * PNG and JPEG pictures as upright pixels, in plain JavaScript. Import it when
 * a picture arrives, never at start.
 */

import jpeg from "jpeg-js";
import { PNG } from "pngjs";

export interface ImageHeader {
  width: number;
  height: number;
  /** EXIF orientation, 1 to 8. */
  orientation: number;
}

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, 8 bits per channel. */
  data: Uint8Array;
}

/** Width and height from a PNG's IHDR. */
function pngInfo(bytes: Buffer): ImageHeader | null {
  if (bytes.length < 29 || bytes.toString("latin1", 12, 16) !== "IHDR") {
    return null;
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    orientation: 1,
  };
}

/** The EXIF orientation (1 to 8) in a TIFF-structured EXIF block. */
function exifOrientation(tiff: Buffer): number {
  if (tiff.length < 8) return 1;
  const order = tiff.toString("latin1", 0, 2);
  if (order !== "II" && order !== "MM") return 1;
  const little = order === "II";
  const u16 = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const u32 = (at: number) =>
    little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at);
  if (u16(2) !== 42) return 1;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return 1;
    // Tag 0x0112 is Orientation, a SHORT kept in the entry itself.
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 2) === 3 ? u16(entry + 8) : 1;
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** Size and EXIF orientation from a JPEG's segments before the image data. */
function jpegInfo(bytes: Buffer): ImageHeader | null {
  let orientation = 1;
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = bytes.readUInt16BE(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    const segment = bytes.subarray(offset + 4, end);
    if (marker === 0xe1 && segment.toString("latin1", 0, 6) === "Exif\0\0") {
      orientation = exifOrientation(segment.subarray(6));
    }
    // SOF0 to SOF15; C4, C8 and CC are other markers in the same range.
    const isFrame =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc;
    if (isFrame) {
      if (segment.length < 5) return null;
      return {
        height: segment.readUInt16BE(1),
        width: segment.readUInt16BE(3),
        orientation,
      };
    }
    offset = end;
  }
  return null;
}

/**
 * Turns RGBA pixels upright for an EXIF orientation, as a viewer would show
 * them. 5 to 8 swap the width and height.
 */
export function orientPixels(image: Pixels, orientation: number): Pixels {
  if (orientation < 2 || orientation > 8) return image;
  const { width: w, height: h } = image;
  const aligned =
    image.data.byteOffset % 4 === 0 ? image.data : image.data.slice();
  const source = new Uint32Array(aligned.buffer, aligned.byteOffset, w * h);
  const swap = orientation >= 5;
  const outWidth = swap ? h : w;
  const outHeight = swap ? w : h;
  // Output pixel (x, y) comes from source pixel base + x * dx + y * dy.
  const [base, dx, dy] = {
    2: [w - 1, -1, w],
    3: [w * h - 1, -1, -w],
    4: [w * (h - 1), 1, -w],
    5: [0, w, 1],
    6: [w * (h - 1), -w, 1],
    7: [w * h - 1, -w, -1],
    8: [w - 1, w, -1],
  }[orientation]!;
  const out = new Uint32Array(w * h);
  let i = 0;
  for (let y = 0; y < outHeight; y++) {
    let from = base + y * dy;
    for (let x = 0; x < outWidth; x++) {
      out[i++] = source[from]!;
      from += dx;
    }
  }
  return {
    width: outWidth,
    height: outHeight,
    data: new Uint8Array(out.buffer),
  };
}

export function isOpaque(data: Uint8Array): boolean {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] !== 255) return false;
  }
  return true;
}

/** Size and orientation from the header, before anything is decoded. */
export function imageHeader(
  bytes: Buffer,
  extension: "png" | "jpg",
): ImageHeader {
  const info = extension === "png" ? pngInfo(bytes) : jpegInfo(bytes);
  if (!info?.width || !info.height) throw new Error("Image size not found");
  return info;
}

/** The pixels, turned upright. Check the size in the header first. */
export function decodePixels(
  bytes: Buffer,
  extension: "png" | "jpg",
  { width, height, orientation }: ImageHeader,
): Pixels {
  if (extension === "png") {
    const png = PNG.sync.read(bytes, { checkCRC: true });
    return { width: png.width, height: png.height, data: png.data };
  }
  const image = jpeg.decode(bytes, {
    useTArray: true,
    formatAsRGBA: true,
    maxResolutionInMP: Math.ceil((width * height) / 1_000_000),
  });
  return orientPixels(image, orientation);
}

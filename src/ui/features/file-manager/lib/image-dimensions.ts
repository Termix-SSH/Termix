export interface Dimensions {
  width: number;
  height: number;
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

function png(view: DataView): Dimensions {
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Where a run of GIF sub blocks ends. */
function skipBlocks(bytes: Uint8Array, at: number): number {
  while (at < bytes.length && bytes[at] !== 0) at += bytes[at] + 1;
  return at + 1;
}

/** The first frame can be bigger than the screen size at the start. */
function gif(view: DataView, bytes: Uint8Array): Dimensions | null {
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const flags = bytes[10];
  let at = 13 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  while (bytes[at] === 0x21) at = skipBlocks(bytes, at + 2);
  if (bytes[at] !== 0x2c) return null;
  return {
    width: Math.max(
      width,
      view.getUint16(at + 1, true) + view.getUint16(at + 5, true),
    ),
    height: Math.max(
      height,
      view.getUint16(at + 3, true) + view.getUint16(at + 7, true),
    ),
  };
}

function bmp(view: DataView): Dimensions {
  // The oldest header has 16 bit sizes; a negative height means top down.
  if (view.getUint32(14, true) === 12)
    return {
      width: view.getUint16(18, true),
      height: view.getUint16(20, true),
    };
  return {
    width: Math.abs(view.getInt32(18, true)),
    height: Math.abs(view.getInt32(22, true)),
  };
}

const uint24 = (view: DataView, at: number) =>
  view.getUint16(at, true) | (view.getUint8(at + 2) << 16);

function webp(view: DataView, bytes: Uint8Array): Dimensions | null {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === "VP8X")
    return { width: uint24(view, 24) + 1, height: uint24(view, 27) + 1 };
  if (chunk === "VP8 ")
    return {
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  if (chunk !== "VP8L") return null;
  const bits = view.getUint32(21, true);
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

/** Walks the JPEG segments to the frame header. */
function jpeg(view: DataView, bytes: Uint8Array): Dimensions | null {
  let at = 2;
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) at += 1;
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2;
    else if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    )
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    else at += 2 + view.getUint16(at + 2);
  }
  return null;
}

function parse(view: DataView, bytes: Uint8Array): Dimensions | null {
  if (ascii(bytes, 1, 3) === "PNG") return png(view);
  if (ascii(bytes, 0, 4) === "GIF8") return gif(view, bytes);
  if (ascii(bytes, 0, 2) === "BM") return bmp(view);
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP")
    return webp(view, bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(view, bytes);
  return null;
}

/**
 * The pixel size a PNG, JPEG, GIF, WebP or BMP file says it has, without
 * decoding it. Null for anything else and for a broken header.
 */
export function imageDimensions(bytes: Uint8Array): Dimensions | null {
  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const size = parse(view, bytes);
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch {
    // The header ends early.
    return null;
  }
}

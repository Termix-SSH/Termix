/**
 * The image types told apart by their first bytes, by extension.
 */
export const IMAGE_EXTENSIONS = [
  "png",
  "jpg",
  "gif",
  "webp",
  "avif",
  "heic",
  "heif",
  "tiff",
  "jp2",
  "j2k",
  "jxl",
] as const;

export type ImageExtension = (typeof IMAGE_EXTENSIONS)[number];

function startsWith(bytes: Uint8Array, offset: number, magic: number[]) {
  if (bytes.length < offset + magic.length) return false;
  return magic.every((byte, i) => bytes[offset + i] === byte);
}

function ascii(text: string): number[] {
  return Array.from(text, (char) => char.charCodeAt(0));
}

/** The brands of an ISO media file (AVIF, HEIF), from its ftyp box. */
function isoBrands(bytes: Uint8Array): string[] {
  if (!startsWith(bytes, 4, ascii("ftyp"))) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  // A real ftyp box is a few dozen bytes; don't walk a huge claimed one.
  const boxEnd = Math.min(view.getUint32(0), bytes.length, 1024);
  const brands: string[] = [];
  // The major brand, then the compatible brands after the minor version.
  for (let offset = 8; offset + 4 <= boxEnd; offset += offset === 8 ? 8 : 4) {
    brands.push(String.fromCharCode(...bytes.subarray(offset, offset + 4)));
  }
  return brands;
}

/**
 * What a picture is, from its first bytes, as the extension it is stored
 * under. A stranger's MIME type and file name are not trusted.
 */
export function imageExtensionForBytes(
  bytes: Uint8Array,
): ImageExtension | undefined {
  if (startsWith(bytes, 0, [0x89, ...ascii("PNG\r\n"), 0x1a, 0x0a])) {
    return "png";
  }
  if (startsWith(bytes, 0, [0xff, 0xd8, 0xff])) return "jpg";
  if (
    startsWith(bytes, 0, ascii("GIF87a")) ||
    startsWith(bytes, 0, ascii("GIF89a"))
  ) {
    return "gif";
  }
  if (
    startsWith(bytes, 0, ascii("RIFF")) &&
    startsWith(bytes, 8, ascii("WEBP"))
  ) {
    return "webp";
  }
  if (
    startsWith(bytes, 0, [0x49, 0x49, 0x2a, 0x00]) ||
    startsWith(bytes, 0, [0x4d, 0x4d, 0x00, 0x2a]) ||
    startsWith(bytes, 0, [0x49, 0x49, 0x2b, 0x00]) ||
    startsWith(bytes, 0, [0x4d, 0x4d, 0x00, 0x2b])
  ) {
    return "tiff";
  }
  if (startsWith(bytes, 0, [0, 0, 0, 0x0c, ...ascii("jP  \r\n"), 0x87, 0x0a])) {
    return "jp2";
  }
  if (startsWith(bytes, 0, [0xff, 0x4f, 0xff, 0x51])) return "j2k";
  if (
    startsWith(bytes, 0, [0xff, 0x0a]) ||
    startsWith(bytes, 0, [0, 0, 0, 0x0c, ...ascii("JXL \r\n"), 0x87, 0x0a])
  ) {
    return "jxl";
  }
  const brands = isoBrands(bytes);
  if (brands.some((brand) => brand === "avif" || brand === "avis")) {
    return "avif";
  }
  if (
    brands.some((brand) =>
      ["heic", "heix", "heim", "heis", "hevc", "hevx"].includes(brand),
    )
  ) {
    return "heic";
  }
  if (brands.some((brand) => brand === "mif1" || brand === "msf1")) {
    return "heif";
  }
  return undefined;
}

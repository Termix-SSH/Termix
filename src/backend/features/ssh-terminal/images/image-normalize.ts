import { PNG } from "pngjs";
import {
  exceedsNormalizedImageSize,
  imageExtensionForBytes,
  type ImageExtension,
} from "./image-utils.js";
import { getErrorMessage } from "../../../utils/error-message.js";
import {
  decodePixels,
  imageHeader,
  isOpaque,
} from "../../../utils/image-pixels.js";

/**
 * Most bytes of pixels decoded from a PNG; a larger one is stored as it came.
 * pngjs gives every PNG four channels, two bytes each at 16 bits, whatever its
 * type, so a file of a few hundred KB can decode to hundreds of MB. This is
 * 16 MP at 8 bits and 8 MP at 16.
 */
const MAX_PNG_DECODED_BYTES = 64_000_000;

/**
 * Most pixels decoded from a JPEG; a larger one is stored as it came. jpeg-js
 * keeps every 8x8 block as its own array on the JS heap, about 10 MB per
 * megapixel for a 4:4:4 JPEG, and running out of the plugin's heap (256 MB)
 * ends the process with every terminal in it.
 */
const MAX_JPEG_INPUT_PIXELS = 16_000_000;

export class ImageNormalizeError extends Error {
  constructor(
    readonly code: "IMAGE_FORMAT_UNSUPPORTED" | "IMAGE_DECODE_FAILED",
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "ImageNormalizeError";
  }
}

export interface NormalizedImage {
  data: Buffer;
  extension: ImageExtension;
}

/**
 * Whether pngjs would decode a PNG to more than MAX_PNG_DECODED_BYTES, from
 * its IHDR. An interlaced PNG counts as too big: pngjs inflates it without a
 * limit.
 */
function pngOverDecodeLimit(
  bytes: Buffer,
  width: number,
  height: number,
): boolean {
  const bytesPerPixel = bytes[24] === 16 ? 8 : 4;
  return (
    bytes[28] !== 0 || width * height * bytesPerPixel > MAX_PNG_DECODED_BYTES
  );
}

/** Runs one step of reading the picture, with the error a caller knows. */
function reading<T>(step: () => T): T {
  try {
    return step();
  } catch (error) {
    throw new ImageNormalizeError(
      "IMAGE_DECODE_FAILED",
      getErrorMessage(error),
      error,
    );
  }
}

/**
 * Turns a PNG or JPEG upload into an upright PNG without its metadata, in
 * plain JavaScript (plugins can't load native modules). Other image formats,
 * a PNG or JPEG over its limit, and an image whose PNG would be over the size
 * limit are kept as they came, under the extension their first bytes give.
 */
export function normalizeImage(
  bytes: Buffer,
  maxBytes?: number,
): NormalizedImage {
  const extension = imageExtensionForBytes(bytes);
  if (!extension) {
    throw new ImageNormalizeError(
      "IMAGE_FORMAT_UNSUPPORTED",
      "Unsupported image format",
    );
  }
  if (extension !== "png" && extension !== "jpg") {
    return { data: bytes, extension };
  }
  const header = reading(() => imageHeader(bytes, extension));
  const { width, height } = header;
  if (extension === "jpg" && width * height > MAX_JPEG_INPUT_PIXELS) {
    return { data: bytes, extension };
  }
  if (extension === "png" && pngOverDecodeLimit(bytes, width, height)) {
    return { data: bytes, extension };
  }
  // The route refuses a file over the size limit, so don't spend time decoding it.
  if (exceedsNormalizedImageSize(bytes.length, maxBytes)) {
    return { data: bytes, extension };
  }
  const image = reading(() => decodePixels(bytes, extension, header));
  // Sized after construction, so PNG doesn't allocate a second pixel buffer.
  const png = new PNG();
  png.width = image.width;
  png.height = image.height;
  png.data = Buffer.from(
    image.data.buffer,
    image.data.byteOffset,
    image.data.length,
  );
  const data = PNG.sync.write(png, {
    colorType: isOpaque(image.data) ? 2 : 6,
  });
  // A photo is often far bigger as a PNG than as a JPEG.
  if (exceedsNormalizedImageSize(data.length, maxBytes)) {
    return { data: bytes, extension };
  }
  return { data, extension: "png" };
}

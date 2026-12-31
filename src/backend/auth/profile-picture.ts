/**
 * The profile picture a single sign-on hands over. It is read after the login
 * has gone on, checked by its first bytes, shrunk and stored, so a browser
 * only ever loads it from this server.
 */

import crypto from "node:crypto";
import { createCurrentUserPictureRepository } from "../database/repositories/factory.js";
import { userEvents } from "../http/user-events.js";
import { authLogger } from "../logging/logger.js";
import { getErrorMessage } from "../utils/error-message.js";
import { imageExtensionForBytes } from "../utils/image-kind.js";
import type { Pixels } from "../utils/image-pixels.js";
import { ConcurrentLimiter } from "../utils/limiter.js";
import type { PictureLoader } from "./types.js";

/** The most a picture may weigh as the provider sends it. */
export const MAX_PICTURE_BYTES = 1024 * 1024;
/** Said to the user's open windows when their picture changed. */
export const PICTURE_EVENT = "profile-picture";

const SIZE = 128;
/** Decoding a JPEG takes some 25 MB per megapixel for a moment. */
const MAX_PIXELS = 4_000_000;
/** A GIF or WebP is kept as it came, so it has to be small already. */
const MAX_KEPT_BYTES = 64 * 1024;

// A wave of sign ins decodes a few at a time.
const limiter = new ConcurrentLimiter(2, 200);

/** The middle square of the picture at SIZE or smaller, each pixel an average. */
function square(image: Pixels): Pixels {
  const side = Math.min(image.width, image.height);
  const size = Math.min(SIZE, side);
  const left = (image.width - side) >> 1;
  const top = (image.height - side) >> 1;
  const edge = (i: number) => Math.floor((i * side) / size);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0, 0];
      let count = 0;
      for (let sy = top + edge(y); sy < top + edge(y + 1); sy++) {
        for (let sx = left + edge(x); sx < left + edge(x + 1); sx++) {
          const from = (sy * image.width + sx) * 4;
          const alpha = image.data[from + 3];
          for (let c = 0; c < 3; c++) sum[c] += image.data[from + c] * alpha;
          sum[3] += alpha;
          count++;
        }
      }
      const to = (y * size + x) * 4;
      for (let c = 0; c < 3; c++) data[to + c] = sum[c] / (sum[3] || 1);
      data[to + 3] = sum[3] / count;
    }
  }
  return { width: size, height: size, data };
}

/** A small square JPEG or PNG of the picture, or null when it is not one. */
export async function shrinkPicture(bytes: Buffer): Promise<Buffer | null> {
  const kind = imageExtensionForBytes(bytes);
  if (kind === "gif" || kind === "webp") {
    return bytes.length <= MAX_KEPT_BYTES ? bytes : null;
  }
  if (kind !== "png" && kind !== "jpg") return null;
  // An interlaced PNG is inflated without a limit.
  if (kind === "png" && bytes[28] !== 0) return null;
  const [{ decodePixels, imageHeader, isOpaque }, jpeg, { PNG }] =
    await Promise.all([
      import("../utils/image-pixels.js"),
      import("jpeg-js"),
      import("pngjs"),
    ]);
  try {
    const header = imageHeader(bytes, kind);
    if (header.width * header.height > MAX_PIXELS) return null;
    const small = square(decodePixels(bytes, kind, header));
    if (isOpaque(small.data)) {
      return jpeg.default.encode(small, 85).data;
    }
    const png = new PNG({ width: small.width, height: small.height });
    png.data.set(small.data);
    return PNG.sync.write(png);
  } catch {
    return null;
  }
}

/** The content type of a stored picture. */
export function pictureType(image: Buffer): string {
  const kind = imageExtensionForBytes(image) ?? "png";
  return `image/${kind === "jpg" ? "jpeg" : kind}`;
}

function changed(userId: string): void {
  userEvents.publishAll(userId, PICTURE_EVENT, {});
}

/** Takes the user's picture away, or only one that this sign in gave. */
export async function removeProfilePicture(
  userId: string,
  provider?: string,
): Promise<void> {
  const pictures = createCurrentUserPictureRepository();
  if (await pictures.delete(userId, provider)) changed(userId);
}

async function store(
  userId: string,
  provider: string,
  load: PictureLoader | null,
): Promise<void> {
  const bytes = load ? await load() : null;
  const image = bytes ? await shrinkPicture(bytes) : null;
  if (!image) return removeProfilePicture(userId, provider);
  const etag = crypto
    .createHash("sha256")
    .update(image)
    .digest("hex")
    .slice(0, 32);
  const pictures = createCurrentUserPictureRepository();
  const current = await pictures.findByUserId(userId);
  if (current?.etag === etag && current.provider === provider) return;
  await pictures.save(userId, {
    provider,
    etag,
    data: image.toString("base64"),
  });
  changed(userId);
}

/** Keeps the user's picture in step with a sign in. Never throws. */
export async function syncProfilePicture(
  userId: string,
  provider: string,
  load: PictureLoader | null,
): Promise<void> {
  try {
    await limiter.run(() => store(userId, provider, load));
  } catch (error) {
    authLogger.warn(
      `Could not update a profile picture: ${getErrorMessage(error)}`,
      { operation: "profile_picture_failed", userId },
    );
  }
}

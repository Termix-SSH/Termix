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
import { ConcurrentLimiter } from "../utils/limiter.js";
import type { PictureLoader } from "./types.js";

/** The most a picture may weigh as the provider sends it. */
export const MAX_PICTURE_BYTES = 1024 * 1024;
export const PICTURE_TYPE = "image/webp";
/** Said to the user's open windows when their picture changed. */
export const PICTURE_EVENT = "profile-picture";

const SIZE = 128;
const ACCEPTED = new Set(["png", "jpg", "gif", "webp"]);

// A wave of sign ins decodes a few at a time.
const limiter = new ConcurrentLimiter(2, 200);

/** A small square WebP of the picture, or null when it is not one. */
export async function shrinkPicture(bytes: Buffer): Promise<Buffer | null> {
  const kind = imageExtensionForBytes(bytes);
  if (!kind || !ACCEPTED.has(kind)) return null;
  const { default: sharp } = await import("sharp");
  try {
    return await sharp(bytes, { limitInputPixels: 4096 * 4096 })
      .rotate()
      .resize(SIZE, SIZE, { fit: "cover", withoutEnlargement: true })
      .webp()
      .toBuffer();
  } catch {
    return null;
  }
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

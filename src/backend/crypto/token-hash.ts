import crypto from "node:crypto";

const PREFIX = "sha256:";

/**
 * For long random tokens (API keys, invite links). Nobody can guess one, so a
 * plain hash is as safe as a slow one.
 */
export function hashToken(token: string): string {
  return PREFIX + crypto.createHash("sha256").update(token).digest("hex");
}

export function isTokenHash(stored: string): boolean {
  return stored.startsWith(PREFIX);
}

export function matchesTokenHash(token: string, stored: string): boolean {
  const actual = Buffer.from(hashToken(token));
  const wanted = Buffer.from(stored);
  return (
    actual.length === wanted.length && crypto.timingSafeEqual(actual, wanted)
  );
}

import {
  createHash,
  randomBytes,
  scrypt,
  timingSafeEqual,
  type BinaryLike,
} from "node:crypto";
import { promisify } from "node:util";

const TOKEN_PREFIX = "sha256:";
const PASSWORD_PREFIX = "scrypt";
const KEY_BYTES = 32;

const derive = promisify(scrypt) as (
  password: BinaryLike,
  salt: BinaryLike,
  length: number,
) => Promise<Buffer>;

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Link tokens are random, so a plain hash is enough to store them. */
export function hashToken(token: string): string {
  return TOKEN_PREFIX + createHash("sha256").update(token).digest("hex");
}

export function isHashedToken(value: string): boolean {
  return value.startsWith(TOKEN_PREFIX);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, KEY_BYTES);
  return [PASSWORD_PREFIX, salt.toString("hex"), key.toString("hex")].join(":");
}

export async function checkPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const [prefix, salt, key] = stored.split(":");
  if (prefix !== PASSWORD_PREFIX || !salt || !key) return false;
  const expected = Buffer.from(key, "hex");
  if (expected.length !== KEY_BYTES) return false;
  return timingSafeEqual(
    expected,
    await derive(password, Buffer.from(salt, "hex"), KEY_BYTES),
  );
}

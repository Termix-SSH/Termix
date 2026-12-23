import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// One time codes: RFC 4226 (HOTP) and RFC 6238 (TOTP).

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;
/** Steps accepted on each side of now, for clocks that are a little off. */
const WINDOW_STEPS = 2;
/** 160 bits, the length RFC 4226 recommends. */
const SECRET_BYTES = 20;

export type OtpAlgorithm = "sha1" | "sha256" | "sha512";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of clean) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error("The TOTP secret is not base32");
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The code for one counter value. */
export function hotp(
  key: Uint8Array,
  counter: number,
  options: { digits?: number; algorithm?: OtpAlgorithm } = {},
): string {
  const digits = options.digits ?? DIGITS;
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac(options.algorithm ?? "sha1", key)
    .update(message)
    .digest();
  const offset = hmac[hmac.length - 1] & 0xf;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
  return String(code).padStart(digits, "0");
}

/** The time step a six digit code belongs to, or null when it is not current. */
export function matchTotpStep(
  secret: string,
  code: string,
  now = Date.now(),
): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const key = base32Decode(secret);
  const given = Buffer.from(code);
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  let match: number | null = null;
  // Checks the whole window every time, so timing says nothing about the code.
  for (let delta = WINDOW_STEPS; delta >= -WINDOW_STEPS; delta--) {
    const step = current + delta;
    if (timingSafeEqual(Buffer.from(hotp(key, step)), given)) match = step;
  }
  return match;
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(SECRET_BYTES));
}

/** The address an authenticator app reads from the QR code. */
export function otpauthUrl(secret: string, label: string): string {
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}`;
}

/**
 * Codes for a forgotten password. A code goes to the account's email address
 * when SMTP is set up, else to the server log. It lives 15 minutes, takes 5
 * tries and works once. Only hashes are stored.
 */
import crypto from "node:crypto";
import { SystemCrypto } from "../crypto/system-crypto.js";
import { hashToken, matchesTokenHash } from "../crypto/token-hash.js";
import { createCurrentSettingsRepository } from "../database/repositories/factory.js";
import type { UserRecord } from "../database/repositories/user-repository.js";
import { hit } from "../http/rate-limit.js";
import { authLogger } from "../logging/logger.js";
import { mailReady, sendServerMail } from "../notify/mail.js";
import { getErrorMessage } from "../utils/error-message.js";

const CODE_MS = 15 * 60 * 1000;
const TOKEN_MS = 10 * 60 * 1000;
const TRIES_PER_CODE = 5;
/** With 5 tries each, a day of guessing covers 50 of 900,000 codes. */
const CODES_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

const codeKey = (userId: string) => `reset_code_${userId}`;
const tokenKey = (userId: string) => `temp_reset_token_${userId}`;

interface StoredReset {
  id: string;
  hash: string;
  expiresAt: number;
}

/**
 * A 6 digit code is quick to guess from a plain hash, so the server's key
 * goes into this one.
 */
async function hashCode(id: string, code: string): Promise<string> {
  const key = await SystemCrypto.getInstance().getEncryptionKey();
  return crypto
    .createHmac("sha256", key)
    .update(`password-reset:${id}:${code}`)
    .digest("hex");
}

async function readStored(key: string): Promise<StoredReset | null> {
  const settings = createCurrentSettingsRepository();
  const raw = await settings.get(key);
  if (!raw) return null;
  try {
    const stored = JSON.parse(raw) as Partial<StoredReset>;
    if (
      typeof stored.id === "string" &&
      typeof stored.hash === "string" &&
      typeof stored.expiresAt === "number" &&
      stored.expiresAt > Date.now()
    ) {
      return stored as StoredReset;
    }
  } catch {
    // An unreadable row counts as no code.
  }
  await settings.delete(key);
  return null;
}

function logCode(username: string, code: string): void {
  authLogger.info(
    `Password reset code for user ${username}: ${code} (works for 15 minutes)`,
    { private: true },
  );
}

/** Makes a new code for a user and sends it. An older one stops working. */
export async function sendResetCode(user: UserRecord): Promise<void> {
  if (hit(`reset-codes:${user.id}`, { max: CODES_PER_DAY, windowMs: DAY_MS })) {
    authLogger.warn("Too many password reset codes for one account today", {
      operation: "password_reset_code_limit",
      userId: user.id,
    });
    return;
  }
  const code = crypto.randomInt(100000, 1000000).toString();
  const id = crypto.randomUUID();
  const stored: StoredReset = {
    id,
    hash: await hashCode(id, code),
    expiresAt: Date.now() + CODE_MS,
  };
  await createCurrentSettingsRepository().set(
    codeKey(user.id),
    JSON.stringify(stored),
  );

  if (!user.email || !(await mailReady())) {
    logCode(user.username, code);
    return;
  }
  try {
    await sendServerMail(
      user.email,
      "Your Termix password reset code",
      [
        `The code to reset the Termix password of ${user.username} is ${code}.`,
        "It works once, for 15 minutes.",
        "",
        "If you did not ask for this, ignore this email. Your password stays the same.",
      ].join("\n"),
    );
    authLogger.info("Password reset code sent by email", {
      operation: "password_reset_mail",
      userId: user.id,
    });
  } catch (error) {
    authLogger.warn(
      "Could not send the password reset email, the code is in this log",
      {
        operation: "password_reset_mail_failed",
        userId: user.id,
        error: getErrorMessage(error, "Unknown"),
      },
    );
    logCode(user.username, code);
  }
}

/** Trades a code for a token that can set the new password, or null. */
export async function redeemResetCode(
  userId: string,
  code: string,
): Promise<string | null> {
  const settings = createCurrentSettingsRepository();
  const stored = await readStored(codeKey(userId));
  if (!stored) return null;
  if (
    hit(`reset-tries:${stored.id}`, { max: TRIES_PER_CODE, windowMs: CODE_MS })
  ) {
    await settings.delete(codeKey(userId));
    return null;
  }
  const actual = Buffer.from(await hashCode(stored.id, code));
  const wanted = Buffer.from(stored.hash);
  if (
    actual.length !== wanted.length ||
    !crypto.timingSafeEqual(actual, wanted)
  ) {
    return null;
  }
  await settings.delete(codeKey(userId));

  const token = crypto.randomBytes(32).toString("base64url");
  const row: StoredReset = {
    id: stored.id,
    hash: hashToken(token),
    expiresAt: Date.now() + TOKEN_MS,
  };
  await settings.set(tokenKey(userId), JSON.stringify(row));
  return token;
}

export async function isResetTokenValid(
  userId: string,
  token: string,
): Promise<boolean> {
  const stored = await readStored(tokenKey(userId));
  return !!stored && matchesTokenHash(token, stored.hash);
}

/** Forgets open codes, after a reset or when the account goes away. */
export async function clearPasswordReset(userId: string): Promise<void> {
  const settings = createCurrentSettingsRepository();
  await settings.delete(codeKey(userId));
  await settings.delete(tokenKey(userId));
}

/**
 * The rules for a new password. They count when one is set, never at login,
 * so passwords people already have keep working.
 */
import crypto from "node:crypto";
import { getCurrentSettingValue } from "../database/repositories/factory.js";
import { authLogger } from "../logging/logger.js";
import { fetchWithProxy } from "../network/proxy-agent.js";
import { getErrorMessage } from "../utils/error-message.js";

export const MIN_LENGTH_KEY = "password_min_length";
export const BREACH_CHECK_KEY = "password_breach_check";
export const LOWEST_MIN_LENGTH = 8;
export const HIGHEST_MIN_LENGTH = 64;
const MAX_LENGTH = 1024;
const BREACH_TIMEOUT_MS = 4000;

export interface PasswordRules {
  minLength: number;
  /** Look new passwords up in haveibeenpwned. */
  checkBreached: boolean;
}

export interface PasswordProblem {
  error: string;
  code: "PASSWORD_TOO_SHORT" | "PASSWORD_TOO_LONG" | "PASSWORD_BREACHED";
  minLength?: number;
}

export function isValidMinLength(value: unknown): value is number {
  return (
    Number.isInteger(value) &&
    (value as number) >= LOWEST_MIN_LENGTH &&
    (value as number) <= HIGHEST_MIN_LENGTH
  );
}

export function getPasswordRules(): PasswordRules {
  const minLength = Number(getCurrentSettingValue(MIN_LENGTH_KEY));
  return {
    minLength: isValidMinLength(minLength) ? minLength : LOWEST_MIN_LENGTH,
    checkBreached: getCurrentSettingValue(BREACH_CHECK_KEY) === "true",
  };
}

/**
 * Asks haveibeenpwned with the first 5 characters of the SHA-1 only. When the
 * service can't be reached the password is allowed.
 */
async function isBreached(password: string): Promise<boolean> {
  const sha1 = crypto
    .createHash("sha1")
    .update(password)
    .digest("hex")
    .toUpperCase();
  try {
    const res = await fetchWithProxy(
      `https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`,
      {
        // Padding hides from the network how many matches there were.
        headers: { "Add-Padding": "true", "User-Agent": "Termix" },
        signal: AbortSignal.timeout(BREACH_TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`status ${res.status}`);
    const rest = sha1.slice(5);
    return (await res.text()).split("\n").some((line) => {
      const [suffix, count] = line.trim().split(":");
      return suffix === rest && Number(count) > 0;
    });
  } catch (error) {
    authLogger.warn("Breached password check skipped", {
      operation: "password_breach_check",
      error: getErrorMessage(error, "Unknown"),
    });
    return false;
  }
}

/** What is wrong with a new password, or null when it can be used. */
export async function checkNewPassword(
  password: string,
): Promise<PasswordProblem | null> {
  const { minLength, checkBreached } = getPasswordRules();
  if (password.length < minLength) {
    return {
      error: `Password must be at least ${minLength} characters`,
      code: "PASSWORD_TOO_SHORT",
      minLength,
    };
  }
  if (password.length > MAX_LENGTH) {
    return {
      error: `Password can have at most ${MAX_LENGTH} characters`,
      code: "PASSWORD_TOO_LONG",
    };
  }
  if (checkBreached && (await isBreached(password))) {
    return {
      error: "This password was found in a data breach. Pick another one.",
      code: "PASSWORD_BREACHED",
    };
  }
  return null;
}

/**
 * Locks a login out after too many wrong tries. How many requests may reach
 * these checks at all is http/rate-limit.ts.
 */

import { clientNetwork } from "../http/address-list.js";
import { coreTimers } from "../schedule/timers.js";

const MINUTE = 60 * 1000;

interface Attempt {
  count: number;
  firstAttempt: number;
  lockedUntil?: number;
}

interface LockStatus {
  locked: boolean;
  remainingTime?: number;
}

/** Tries per key: too many inside the window lock the key for a while. */
class Lockout {
  private readonly attempts = new Map<string, Attempt>();

  constructor(
    private readonly limit: {
      tries: number;
      windowMs: number;
      lockMs: number;
    },
  ) {
    coreTimers.every(5 * MINUTE, () => {
      const now = Date.now();
      for (const [key, attempt] of this.attempts) {
        if (!this.counts(attempt, now)) this.attempts.delete(key);
      }
    });
  }

  record(key: string): void {
    const now = Date.now();
    const attempt = this.attempts.get(key);
    if (!attempt || !this.counts(attempt, now)) {
      this.attempts.set(key, { count: 1, firstAttempt: now });
      return;
    }
    attempt.count++;
    if (attempt.count >= this.limit.tries) {
      attempt.lockedUntil = now + this.limit.lockMs;
    }
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }

  /** Takes one try back, and the lock it caused. */
  forgive(key: string): void {
    const attempt = this.attempts.get(key);
    if (!attempt) return;
    attempt.count--;
    if (attempt.count < this.limit.tries) attempt.lockedUntil = undefined;
    if (attempt.count <= 0) this.attempts.delete(key);
  }

  status(key: string): LockStatus {
    const now = Date.now();
    const until = this.attempts.get(key)?.lockedUntil;
    return until && until > now
      ? { locked: true, remainingTime: Math.ceil((until - now) / 1000) }
      : { locked: false };
  }

  remaining(key: string): number {
    const attempt = this.attempts.get(key);
    const used =
      attempt && this.counts(attempt, Date.now()) ? attempt.count : 0;
    return Math.max(0, this.limit.tries - used);
  }

  /** A lock holds until it ends, also when the window ended before it. */
  private counts(attempt: Attempt, now: number): boolean {
    return (
      (attempt.lockedUntil ?? 0) > now ||
      now - attempt.firstAttempt <= this.limit.windowMs
    );
  }
}

const LOGIN = { tries: 5, windowMs: 10 * MINUTE, lockMs: 10 * MINUTE };
const CODE = { tries: 5, windowMs: 15 * MINUTE, lockMs: 5 * MINUTE };

/**
 * The name tries are counted under. A database may find one account by several
 * spellings of its name, so an account that exists counts by its own.
 */
export function attemptName(typed: string, stored?: string): string {
  return (stored ?? typed).trim().toLowerCase();
}

class LoginRateLimiter {
  private readonly ips = new Lockout(LOGIN);
  private readonly usernames = new Lockout(LOGIN);
  private readonly totp = new Lockout(CODE);
  private readonly resetCodes = new Lockout(CODE);

  recordFailedAttempt(ip: string, username?: string): void {
    this.ips.record(clientNetwork(ip));
    if (username) this.usernames.record(username);
  }

  /** Tries count before the check runs, so a right one is taken back. */
  forgiveAttempt(ip: string, username?: string): void {
    this.ips.forgive(clientNetwork(ip));
    if (username) this.usernames.forgive(username);
  }

  resetAttempts(ip: string, username?: string): void {
    this.ips.reset(clientNetwork(ip));
    if (username) this.usernames.reset(username);
  }

  isLocked(ip: string, username?: string): LockStatus {
    const byIp = this.ips.status(clientNetwork(ip));
    return byIp.locked || !username ? byIp : this.usernames.status(username);
  }

  getRemainingAttempts(ip: string, username?: string): number {
    const byIp = this.ips.remaining(clientNetwork(ip));
    return username ? Math.min(byIp, this.usernames.remaining(username)) : byIp;
  }

  recordFailedTOTPAttempt(userId: string): void {
    this.totp.record(userId);
  }

  resetTOTPAttempts(userId: string): void {
    this.totp.reset(userId);
  }

  isTOTPLocked(userId: string): LockStatus {
    return this.totp.status(userId);
  }

  getRemainingTOTPAttempts(userId: string): number {
    return this.totp.remaining(userId);
  }

  recordResetCodeAttempt(username: string): void {
    this.resetCodes.record(username);
  }

  resetResetCodeAttempts(username: string): void {
    this.resetCodes.reset(username);
  }

  isResetCodeLocked(username: string): LockStatus {
    return this.resetCodes.status(username);
  }

  getRemainingResetCodeAttempts(username: string): number {
    return this.resetCodes.remaining(username);
  }
}

export const loginRateLimiter = new LoginRateLimiter();

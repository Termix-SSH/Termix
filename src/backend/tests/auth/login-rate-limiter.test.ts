import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginRateLimiter } from "../../auth/login-rate-limiter.js";

// The limiter is a shared singleton, so each test uses unique ip/username keys
// and resets them to stay isolated.
describe("loginRateLimiter login attempts", () => {
  let ip: string;
  let username: string;
  let counter = 0;

  beforeEach(() => {
    counter += 1;
    ip = `10.0.0.${counter}`;
    username = `user${counter}`;
    loginRateLimiter.resetAttempts(ip, username);
  });

  it("starts unlocked with the full attempt budget", () => {
    expect(loginRateLimiter.isLocked(ip, username).locked).toBe(false);
    expect(loginRateLimiter.getRemainingAttempts(ip, username)).toBe(5);
  });

  it("decrements remaining attempts on each failure", () => {
    loginRateLimiter.recordFailedAttempt(ip, username);
    expect(loginRateLimiter.getRemainingAttempts(ip, username)).toBe(4);
    loginRateLimiter.recordFailedAttempt(ip, username);
    expect(loginRateLimiter.getRemainingAttempts(ip, username)).toBe(3);
  });

  it("locks the account after 5 failed attempts", () => {
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.recordFailedAttempt(ip, username);
    }
    const result = loginRateLimiter.isLocked(ip, username);
    expect(result.locked).toBe(true);
    expect(result.remainingTime).toBeGreaterThan(0);
    expect(loginRateLimiter.getRemainingAttempts(ip, username)).toBe(0);
  });

  it("clears the lock and counters on reset (successful login)", () => {
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.recordFailedAttempt(ip, username);
    }
    expect(loginRateLimiter.isLocked(ip, username).locked).toBe(true);

    loginRateLimiter.resetAttempts(ip, username);
    expect(loginRateLimiter.isLocked(ip, username).locked).toBe(false);
    expect(loginRateLimiter.getRemainingAttempts(ip, username)).toBe(5);
  });

  it("locks by IP even without a username", () => {
    const soloIp = `192.168.1.${counter}`;
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.recordFailedAttempt(soloIp);
    }
    expect(loginRateLimiter.isLocked(soloIp).locked).toBe(true);
    loginRateLimiter.resetAttempts(soloIp);
  });
});

describe("loginRateLimiter TOTP attempts", () => {
  let userId: string;
  let counter = 0;

  beforeEach(() => {
    counter += 1;
    userId = `totp-user${counter}`;
    loginRateLimiter.resetTOTPAttempts(userId);
  });

  it("locks TOTP after 5 failures and resets cleanly", () => {
    expect(loginRateLimiter.isTOTPLocked(userId).locked).toBe(false);
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.recordFailedTOTPAttempt(userId);
    }
    expect(loginRateLimiter.isTOTPLocked(userId).locked).toBe(true);
    expect(loginRateLimiter.getRemainingTOTPAttempts(userId)).toBe(0);

    loginRateLimiter.resetTOTPAttempts(userId);
    expect(loginRateLimiter.isTOTPLocked(userId).locked).toBe(false);
    expect(loginRateLimiter.getRemainingTOTPAttempts(userId)).toBe(5);
  });
});

describe("loginRateLimiter password-reset-code attempts", () => {
  let username: string;
  let counter = 0;

  beforeEach(() => {
    counter += 1;
    username = `reset-user${counter}`;
    loginRateLimiter.resetResetCodeAttempts(username);
  });

  it("locks reset codes after 5 failures and resets cleanly", () => {
    expect(loginRateLimiter.isResetCodeLocked(username).locked).toBe(false);
    for (let i = 0; i < 5; i++) {
      loginRateLimiter.recordResetCodeAttempt(username);
    }
    expect(loginRateLimiter.isResetCodeLocked(username).locked).toBe(true);

    loginRateLimiter.resetResetCodeAttempts(username);
    expect(loginRateLimiter.isResetCodeLocked(username).locked).toBe(false);
  });
});

describe("loginRateLimiter over time", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const after = (minutes: number) => vi.advanceTimersByTime(minutes * 60_000);

  it("counts login tries for 10 minutes and locks for 10", () => {
    const [ip, name] = ["10.7.7.7", "timed"];
    for (let i = 0; i < 4; i++) loginRateLimiter.recordFailedAttempt(ip, name);
    after(10.1);
    expect(loginRateLimiter.getRemainingAttempts(ip, name)).toBe(5);
    for (let i = 0; i < 5; i++) loginRateLimiter.recordFailedAttempt(ip, name);
    after(9.9);
    expect(loginRateLimiter.isLocked("10.7.7.8", name)).toEqual({
      locked: true,
      remainingTime: 6,
    });
    after(0.2);
    expect(loginRateLimiter.isLocked(ip, name)).toEqual({ locked: false });
    expect(loginRateLimiter.getRemainingAttempts(ip, name)).toBe(5);
  });

  it("counts codes for a minute, and a lock outlives that minute", () => {
    const user = "timed-totp";
    const fail = () => loginRateLimiter.recordFailedTOTPAttempt(user);
    for (let i = 0; i < 4; i++) fail();
    after(1.1);
    expect(loginRateLimiter.getRemainingTOTPAttempts(user)).toBe(5);
    for (let i = 0; i < 5; i++) fail();
    after(4);
    // One more wrong code must not start a fresh count.
    fail();
    expect(loginRateLimiter.isTOTPLocked(user).locked).toBe(true);
    after(5.1);
    expect(loginRateLimiter.isTOTPLocked(user).locked).toBe(false);
  });
});

/** GHSA-3w97-qgmf-p578 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const find = vi.hoisted(() => vi.fn());
vi.mock("../../database/repositories/factory.js", () => ({
  createCurrentUserRepository: () => ({ findByUsername: find }),
}));
vi.mock("../../auth/core-auth.js", () => ({
  getPasswordLoginStatus: async () => ({ allowed: true }),
}));
vi.mock("../../auth/login-history.js", () => ({ recordLogin: async () => {} }));
vi.mock("../../auth/passwords.js", () => ({
  verifyPassword: async () => false,
  needsRehash: () => false,
  hashPassword: async () => "",
}));

import { verifyPasswordLogin } from "../../auth/builtin-login-methods.js";
import { loginRateLimiter } from "../../auth/login-rate-limiter.js";
import { clientNetwork } from "../../http/address-list.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("adds wrong codes up when they come slowly", () => {
  const user = "slow-codes";
  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(2 * 60_000);
    loginRateLimiter.recordFailedTOTPAttempt(user);
    loginRateLimiter.recordResetCodeAttempt(user);
  }
  expect(loginRateLimiter.isTOTPLocked(user).locked).toBe(true);
  expect(loginRateLimiter.isResetCodeLocked(user).locked).toBe(true);
});

it("counts wrong passwords against the account, however its name is spelled", async () => {
  // MySQL finds the same account by all of these.
  find.mockResolvedValue({ id: "u", username: "Rene", passwordHash: "x" });
  const spellings = ["Rene", "rene", "RENE", "René", "renè", "rêne"];
  const codes: unknown[] = [];
  for (const [i, username] of spellings.entries()) {
    const attempt = verifyPasswordLogin({
      body: { username, password: "wrong" },
      ip: `192.0.2.${i + 1}`,
    }).catch((error: { status: number }) => error.status);
    await vi.advanceTimersByTimeAsync(600);
    codes.push(await attempt);
  }
  expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
});

describe("one IPv6 network", () => {
  it("counts as one client", () => {
    for (let i = 1; i <= 5; i++) {
      loginRateLimiter.recordFailedAttempt(`2001:db8:1:2::${i}`);
    }
    expect(loginRateLimiter.isLocked("2001:db8:1:2:ffff::1").locked).toBe(true);
    expect(loginRateLimiter.isLocked("2001:db8:1:3::1").locked).toBe(false);
  });

  it("has one name", () => {
    expect(clientNetwork("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(clientNetwork("10.0.0.1")).toBe("10.0.0.1");
    expect(clientNetwork("2001:db8::1%eth0")).toBe("2001:db8:0:0::/64");
    expect(clientNetwork("::1")).toBe("0:0:0:0::/64");
    expect(clientNetwork("unknown")).toBe("unknown");
  });
});

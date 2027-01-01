import { describe, expect, it } from "vitest";
import {
  LoginPageError,
  loginErrorText,
  redirectErrorText,
} from "@/auth/login-errors";

const t = (key: string, opts?: Record<string, unknown>) =>
  opts?.count !== undefined ? `${key}:${opts.count}` : key;

function apiError(status: number, data: Record<string, unknown> = {}) {
  return Object.assign(new Error(String(data.error ?? "x")), {
    name: "ApiError",
    status,
    response: { status, data },
  });
}

describe("loginErrorText", () => {
  it("says when the disk of the server is full", () => {
    expect(loginErrorText(apiError(507, { code: "SERVER_DISK_FULL" }), t)).toBe(
      "auth.errors.serverDiskFull",
    );
  });

  it("reads the same for every wrong login", () => {
    expect(loginErrorText(apiError(401, { error: "No such user" }), t)).toBe(
      "auth.errors.wrongLogin",
    );
    expect(loginErrorText(apiError(401), t, "f", "auth.errors.wrongCode")).toBe(
      "auth.errors.wrongCode",
    );
  });

  it("says how many minutes to wait, rounded up", () => {
    expect(loginErrorText(apiError(429, { remainingTime: 61 }), t)).toBe(
      "auth.errors.tooManyWait:2",
    );
    expect(loginErrorText(apiError(429, { remainingTime: 5 }), t)).toBe(
      "auth.errors.tooManyWait:1",
    );
    expect(loginErrorText(apiError(429), t)).toBe("auth.errors.tooMany");
  });

  it("maps known codes to their own text", () => {
    expect(loginErrorText(apiError(403, { code: "account_disabled" }), t)).toBe(
      "auth.accountDisabled",
    );
    expect(loginErrorText({ code: "SESSION_EXPIRED", status: 401 }, t)).toBe(
      "auth.errors.stepExpired",
    );
  });

  it("hides server error text", () => {
    expect(loginErrorText(apiError(503, { error: "stack" }), t, "fb")).toBe(
      "fb",
    );
  });

  it("tells a network failure apart", () => {
    expect(loginErrorText({ code: "ERR_NETWORK" }, t)).toBe(
      "auth.errors.noServer",
    );
    expect(loginErrorText({ message: "Network Error", status: 0 }, t)).toBe(
      "auth.errors.noServer",
    );
    expect(loginErrorText({ code: "NETWORK_ERROR", status: 0 }, t)).toBe(
      "auth.errors.noServer",
    );
    expect(loginErrorText(new Error("boom"), t, "fb")).toBe("fb");
  });

  it("shows a plugin's own 4xx text", () => {
    expect(loginErrorText(apiError(400, { error: "LDAP is down" }), t)).toBe(
      "LDAP is down",
    );
    expect(loginErrorText(apiError(400, {}), t)).toBe("x");
  });

  it("has its own text for a wrong reset code", () => {
    const wrong = apiError(400, { error: "x", code: "RESET_CODE_INVALID" });
    expect(loginErrorText(wrong, t)).toBe("auth.errors.wrongResetCode");
  });

  it("uses a page error's own text, or the fallback", () => {
    expect(loginErrorText(new LoginPageError("Own text"), t)).toBe("Own text");
    expect(loginErrorText(new LoginPageError(""), t, "fb")).toBe("fb");
  });
});

describe("redirectErrorText", () => {
  it("explains the codes a redirect login can come back with", () => {
    for (const [code, key] of [
      ["registration_disabled", "messages.registrationDisabled"],
      ["user_not_allowed", "messages.userNotAllowed"],
      ["external_login_required", "auth.externalLoginRequired"],
      ["account_pending", "auth.accountPending"],
    ]) {
      expect(redirectErrorText(code, t)).toBe(key);
    }
  });

  it("never shows the text a link brought along", () => {
    for (const text of ["Call 555 1234 to unlock", "constructor", undefined]) {
      expect(redirectErrorText(text, t)).toBe("errors.externalAuthFailed");
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

const finish = vi.hoisted(() => ({
  handOffLogin: vi.fn(async () => false),
  postDesktopToken: vi.fn(() => true),
  postMobileToken: vi.fn(),
  signInHere: vi.fn(async () => {}),
}));
const frame = vi.hoisted(() => ({
  isInElectronWebView: vi.fn(() => false),
  isInMobileWebView: vi.fn(() => false),
}));
vi.mock("@/auth/finish-login", () => finish);
vi.mock("@/lib/embedded-frame", () => frame);
vi.mock("@/api/auth-api", () => ({
  getCurrentToken: vi.fn(async () => "cookie-token"),
}));

import {
  finishUrlLogin,
  parseSecondFactorIds,
  readUrlLogin,
} from "@/auth/url-login";

const handlers = {
  secondFactor: vi.fn(),
  handedOff: vi.fn(),
  signedIn: vi.fn(),
};

afterEach(() => {
  vi.clearAllMocks();
  frame.isInElectronWebView.mockReturnValue(false);
  frame.isInMobileWebView.mockReturnValue(false);
  window.history.replaceState({}, "", "/");
});

describe("readUrlLogin", () => {
  it("reads a second factor step and cleans the address", () => {
    window.history.replaceState({}, "", "/?second_factor=1&temp_token=t1");
    expect(readUrlLogin()).toEqual({
      kind: "second-factor",
      tempToken: "t1",
      factors: [],
    });
    expect(window.location.search).toBe("");
  });

  it("maps known error codes and keeps unknown ones", () => {
    expect(readUrlLogin("?error=account_pending")).toEqual({
      kind: "error",
      key: "auth.accountPending",
      code: "account_pending",
    });
    expect(readUrlLogin("?error=weird")).toMatchObject({ key: null });
  });

  it("reads success and nothing", () => {
    expect(readUrlLogin("?success=1&token=abc")).toEqual({
      kind: "success",
      token: "abc",
    });
    expect(readUrlLogin("")).toEqual({ kind: "none" });
  });

  it("splits factor ids", () => {
    expect(parseSecondFactorIds("totp,,pin").map((f) => f.id)).toEqual([
      "totp",
      "pin",
    ]);
    expect(parseSecondFactorIds(null)).toEqual([]);
  });
});

describe("finishUrlLogin", () => {
  it("signs this window in", async () => {
    await finishUrlLogin(null, handlers);
    expect(finish.signInHere).toHaveBeenCalledWith("", handlers);
  });

  it("stops when the mobile app took it", async () => {
    finish.handOffLogin.mockResolvedValueOnce(true);
    await finishUrlLogin("t", handlers);
    expect(finish.signInHere).not.toHaveBeenCalled();
  });

  it("hands the token to the mobile web view", async () => {
    frame.isInMobileWebView.mockReturnValue(true);
    await finishUrlLogin(null, handlers);
    expect(finish.postMobileToken).toHaveBeenCalledWith("cookie-token");
    expect(handlers.handedOff).toHaveBeenCalled();
  });

  it("hands the token to the desktop window only through the checked target", async () => {
    frame.isInElectronWebView.mockReturnValue(true);
    await finishUrlLogin("t2", handlers);
    expect(finish.postDesktopToken).toHaveBeenCalledWith("oidc_callback", "t2");
    expect(handlers.handedOff).toHaveBeenCalled();
    finish.postDesktopToken.mockReturnValueOnce(false);
    handlers.handedOff.mockClear();
    await finishUrlLogin("t3", handlers);
    expect(handlers.handedOff).not.toHaveBeenCalled();
    expect(finish.signInHere).not.toHaveBeenCalled();
  });
});

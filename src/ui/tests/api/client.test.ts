// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type InternalAxiosRequestConfig,
} from "axios";

const electron = vi.hoisted(() => ({ on: false }));
vi.mock("@/lib/electron", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/electron")>()),
  isElectron: () => electron.on,
}));
vi.mock("@/lib/device-id", () => ({ getDeviceId: () => "device-1" }));

import {
  ApiError,
  authApi,
  forgetClientAuth,
  getCookie,
  handleApiError,
  hostApi,
  isLoginRequestUrl,
  markUserAuthenticated,
  setCookie,
} from "@/api/client";
import { dbHealthMonitor } from "@/lib/db-health-monitor";

let sent: InternalAxiosRequestConfig[] = [];

/** Answers every request, like a server would. */
function answer(status: number, data: unknown = {}): AxiosAdapter {
  return async (config) => {
    sent.push(config);
    const response = {
      status,
      statusText: "",
      data,
      headers: new AxiosHeaders(),
      config,
    };
    if (status < 400) return response;
    throw new AxiosError("failed", "ERR", config, null, response);
  };
}

const offline: AxiosAdapter = async (config) => {
  throw new AxiosError("Network Error", "ERR_NETWORK", config);
};

function caught(error: unknown, operation = "do it"): ApiError {
  let thrown: unknown;
  expect(() => {
    try {
      handleApiError(error, operation);
    } catch (e) {
      thrown = e;
      throw e;
    }
  }).toThrow();
  return thrown as ApiError;
}

const failed = (status: number, data: unknown = {}, url = "/x") =>
  hostApi
    .get(url, { adapter: answer(status, data) })
    .then(() => null)
    .catch((error: unknown) => error);

beforeEach(() => {
  sent = [];
  electron.on = false;
  localStorage.clear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  forgetClientAuth();
  dbHealthMonitor.reset();
  vi.restoreAllMocks();
});

describe("request headers", () => {
  it("names the device, and nothing more in a browser", async () => {
    localStorage.setItem("jwt", "token");
    await hostApi.get("/x", { adapter: answer(200) });
    const headers = sent[0].headers;
    expect(headers.get("X-Termix-Device-ID")).toBe("device-1");
    expect(headers.has("X-Electron-App")).toBe(false);
    expect(headers.has("Authorization")).toBe(false);
  });

  it("carries the login in the desktop app, the trust token only to a login", async () => {
    electron.on = true;
    localStorage.setItem("jwt", "token");
    localStorage.setItem("termixTrustToken", "trust");
    await authApi.get("/users/me", { adapter: answer(200) });
    await authApi.post("/users/login", {}, { adapter: answer(200) });
    expect(sent[0].headers.get("Authorization")).toBe("Bearer token");
    expect(sent[0].headers.get("X-Electron-App")).toBe("true");
    expect(sent[0].headers.has("X-Termix-Trust-Token")).toBe(false);
    expect(sent[1].headers.get("X-Termix-Trust-Token")).toBe("trust");
  });
});

describe("a login that ended", () => {
  it("signs out once, however many requests are refused", async () => {
    const logout = vi.fn();
    window.addEventListener("termix:logout", logout);
    markUserAuthenticated();
    localStorage.setItem("jwt", "token");
    await failed(401, { code: "SESSION_EXPIRED" });
    await failed(401, { code: "SESSION_EXPIRED" });
    window.removeEventListener("termix:logout", logout);
    expect(logout).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem("jwt")).toBeNull();
  });

  it("ignores a refusal of a request from before the last sign in", async () => {
    const logout = vi.fn();
    window.addEventListener("termix:logout", logout);
    const late: AxiosAdapter = async (config) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      markUserAuthenticated();
      return answer(401, { code: "SESSION_EXPIRED" })(config);
    };
    await hostApi.get("/x", { adapter: late }).catch(() => {});
    window.removeEventListener("termix:logout", logout);
    expect(logout).not.toHaveBeenCalled();
  });

  it("does not sign out a visitor who never signed in", async () => {
    const logout = vi.fn();
    window.addEventListener("termix:logout", logout);
    await failed(401, { error: "Missing authentication token" });
    window.removeEventListener("termix:logout", logout);
    expect(logout).not.toHaveBeenCalled();
  });
});

describe("the lost connection notice", () => {
  it("shows when the server is gone and clears with the next answer", async () => {
    await hostApi.get("/x", { adapter: offline }).catch(() => {});
    expect(dbHealthMonitor.isDegraded()).toBe(true);
    await hostApi.get("/x", { adapter: answer(200) });
    expect(dbHealthMonitor.isDegraded()).toBe(false);
  });

  it("stays away for a silent retry", async () => {
    await hostApi
      .get("/x", { adapter: offline, __silentRetry: true } as never)
      .catch(() => {});
    expect(dbHealthMonitor.isDegraded()).toBe(false);
  });
});

describe("handleApiError", () => {
  it.each([
    [
      401,
      {},
      "/x",
      "Authentication required. Please log in again.",
      "AUTH_REQUIRED",
    ],
    [
      401,
      { error: "Wrong password" },
      "/users/login",
      "Wrong password",
      "Wrong password",
    ],
    [
      403,
      {},
      "/x",
      "Access denied. You do not have permission to perform this action.",
      "ACCESS_DENIED",
    ],
    [
      403,
      { error: "Code needed", code: "TOTP_REQUIRED" },
      "/x",
      "Code needed",
      "TOTP_REQUIRED",
    ],
    [
      404,
      {},
      "/x",
      "Resource not found. The requested item may have been deleted.",
      "NOT_FOUND",
    ],
    [
      409,
      { error: "Taken" },
      "/x",
      "Conflict. The resource already exists or is in use.",
      "CONFLICT",
    ],
    [
      409,
      { error: "Edited", code: "EDIT_CONFLICT" },
      "/x",
      "Edited",
      "EDIT_CONFLICT",
    ],
    [
      409,
      { error: "Busy", code: "LOGIN_CHANGING" },
      "/x",
      "Busy",
      "LOGIN_CHANGING",
    ],
    [
      422,
      {},
      "/x",
      "Validation error. Please check your input and try again.",
      "VALIDATION_ERROR",
    ],
    [
      503,
      { error: "secret detail" },
      "/x",
      "Server error occurred. Please try again later.",
      "SERVER_ERROR",
    ],
    [
      507,
      { error: "The disk is full", code: "SERVER_DISK_FULL" },
      "/x",
      "The disk is full",
      "SERVER_DISK_FULL",
    ],
    [400, { error: "Name is empty" }, "/x", "Name is empty", "Name is empty"],
  ])("%i %j", async (status, data, url, message, code) => {
    const error = caught(await failed(status, data, url));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, message, code });
  });

  it.each([
    [403, { code: "X" }, true],
    [409, { code: "EDIT_CONFLICT" }, true],
    [409, {}, false],
    [429, { remainingTime: 60 }, true],
    [404, {}, false],
  ])("%i %j keeps the answer: %s", async (status, data, kept) => {
    const error = caught(await failed(status, data));
    expect(error.response?.data).toEqual(kept ? data : undefined);
  });

  it("passes on an ApiError and wraps anything else", () => {
    const own = new ApiError("own", 400, "OWN");
    expect(caught(own)).toBe(own);
    expect(caught(new Error("boom"), "save")).toMatchObject({
      message: "Unexpected error during save: boom",
      code: "UNKNOWN_ERROR",
    });
  });
});

describe("saved preferences", () => {
  it("round trip through a cookie in a browser", () => {
    void setCookie("copyOnSelect", "yes; no", 1);
    expect(getCookie("copyOnSelect")).toBe("yes; no");
    expect(getCookie("other")).toBeUndefined();
  });

  it("live in local storage in the desktop app, never the login", () => {
    electron.on = true;
    void setCookie("copyOnSelect", "true");
    void setCookie("jwt", "token");
    expect(getCookie("copyOnSelect")).toBe("true");
    expect(localStorage.getItem("jwt")).toBeNull();
    expect(getCookie("jwt")).toBeUndefined();
  });
});

describe("isLoginRequestUrl", () => {
  it("knows the requests that sign someone in", () => {
    for (const url of [
      "/users/login",
      "/users/totp/verify-login",
      "/users/auth/ldap/verify",
      "/users/auth/second-factor/totp/verify?x=1",
    ])
      expect(isLoginRequestUrl(url), url).toBe(true);
    for (const url of ["/users/me", "/users/auth/ldap/verify/x", undefined])
      expect(isLoginRequestUrl(url), String(url)).toBe(false);
  });
});

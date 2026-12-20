import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toasts }));
vi.mock("@/i18n/i18n", () => ({ default: { t: (key: string) => key } }));

import {
  frameBlockedReason,
  framesBlocked,
  resetFramesBlocked,
} from "@/plugin-host/frames/frames-blocked";

const fetchMock = vi.fn();
const FRAME = "<html><head><title>Termix plugin</title></head></html>";

beforeEach(() => {
  resetFramesBlocked();
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("framesBlocked", () => {
  it.each([
    [{ type: "opaqueredirect", status: 0 }],
    [{ type: "basic", status: 401 }],
    [{ type: "basic", status: 403 }],
  ])("blames a proxy for %o", async (response) => {
    fetchMock.mockResolvedValue(response);
    expect(await framesBlocked("demo")).toBe(true);
  });

  it("asks without cookies and does not follow redirects", async () => {
    fetchMock.mockResolvedValue({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => FRAME,
    });
    expect(await framesBlocked("demo")).toBe(false);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/plugin-assets/demo/_frame/frame.html");
    expect(init).toMatchObject({ credentials: "omit", redirect: "manual" });
  });

  it("blames a proxy that answers with its own login page", async () => {
    fetchMock.mockResolvedValue({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => "<html><title>Sign in - Authelia</title></html>",
    });
    expect(await framesBlocked("demo")).toBe(true);
  });

  it("does not blame a server error on a proxy", async () => {
    fetchMock.mockResolvedValue({ type: "basic", status: 502, ok: false });
    expect(await framesBlocked("demo")).toBe(false);
  });

  it("says nothing when the check itself fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await framesBlocked("demo")).toBe(false);
  });

  it("checks once and warns once", async () => {
    fetchMock.mockResolvedValue({ type: "opaqueredirect", status: 0 });
    expect(await frameBlockedReason("a")).toBe("plugins.framesBlocked");
    expect(await frameBlockedReason("b")).toBe("plugins.framesBlocked");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(toasts.error).toHaveBeenCalledTimes(1);
  });

  it("gives no reason when nothing is in the way", async () => {
    fetchMock.mockResolvedValue({
      type: "basic",
      status: 200,
      ok: true,
      text: async () => FRAME,
    });
    expect(await frameBlockedReason("a")).toBeNull();
    expect(toasts.error).not.toHaveBeenCalled();
  });
});

describe("frame page mark", () => {
  it("is still in the kit frame page", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("packages/plugin-kit/frame.html", "utf8")).toContain(
      "<title>Termix plugin</title>",
    );
  });
});

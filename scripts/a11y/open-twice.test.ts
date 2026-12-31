import { afterEach, expect, it, vi } from "vitest";
import { openTwice } from "./open-twice.mjs";

afterEach(() => vi.restoreAllMocks());

function fakePage(blankTimes: number) {
  const listeners: Record<string, (request: { url(): string }) => void> = {};
  return {
    on: vi.fn((name: string, fn: () => void) => (listeners[name] = fn)),
    off: vi.fn(),
    goto: vi.fn(async () => {
      listeners.request({ url: () => "http://app/done.js" });
      listeners.request({ url: () => "http://app/stuck.js" });
      listeners.requestfinished({ url: () => "http://app/done.js" });
    }),
    waitForSelector: vi.fn(async () => {
      if (blankTimes-- > 0) throw new Error("Timeout");
    }),
  };
}

it("opens a page once when it loads", async () => {
  const page = fakePage(0);
  await openTwice(page, "http://app", "aside");
  expect(page.goto).toHaveBeenCalledTimes(1);
  expect(page.off).toHaveBeenCalledTimes(2);
});

it("tries a blank page again and says which file was missing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const page = fakePage(1);
  await openTwice(page, "http://app", "aside");
  expect(page.goto).toHaveBeenCalledTimes(2);
  expect(log).toHaveBeenCalledWith(
    "blank  http://app, waiting for http://app/stuck.js",
  );
});

it("fails when the page stays blank", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(openTwice(fakePage(2), "http://app", "aside")).rejects.toThrow(
    "Timeout",
  );
});

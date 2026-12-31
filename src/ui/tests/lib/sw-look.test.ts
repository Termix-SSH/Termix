import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n/i18n";
import { keepWorkerWords, workerLook } from "@/lib/sw-look";

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.removeAttribute("style");
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

describe("what the worker is told", () => {
  it("sends the colors, and words only when not English", async () => {
    document.documentElement.style.setProperty("--tmx-content", "#101010");
    await i18n.changeLanguage("en");
    const english = await workerLook();
    expect(english.colors.content).toBe("#101010");
    expect(english.words).toBeUndefined();
    await i18n.changeLanguage("de");
    const german = await workerLook();
    expect(german.lang).toBe("de");
    expect(Object.keys(german.words!)).toContain("downTitle");
    await i18n.changeLanguage("en");
  });

  it("sends again only when something changed", async () => {
    vi.useFakeTimers();
    const postMessage = vi.fn();
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) },
    });
    const stop = keepWorkerWords();
    await vi.advanceTimersByTimeAsync(600);
    expect(postMessage).toHaveBeenCalledTimes(1);
    document.documentElement.setAttribute("data-x", "1");
    await vi.advanceTimersByTimeAsync(600);
    expect(postMessage).toHaveBeenCalledTimes(1);
    document.documentElement.style.setProperty("--tmx-content", "#ffffff");
    await vi.advanceTimersByTimeAsync(600);
    expect(postMessage).toHaveBeenCalledTimes(2);
    stop();
    document.documentElement.removeAttribute("data-x");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareClientCacheVersion } from "@/lib/client-cache-version";

afterEach(() => {
  localStorage.clear();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

const registration = (subscribed: boolean) => ({
  pushManager: {
    getSubscription: vi.fn(async () => (subscribed ? {} : null)),
  },
  update: vi.fn(async () => {}),
  unregister: vi.fn(async () => true),
});

describe("a new version of the app", () => {
  it("keeps the worker that alerts are pushed through", async () => {
    const plain = registration(false);
    const pushed = registration(true);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistrations: async () => [plain, pushed] },
    });
    localStorage.setItem("termix_client_cache_version", "1.0.0-old");
    await prepareClientCacheVersion();
    expect(plain.unregister).toHaveBeenCalled();
    expect(pushed.unregister).not.toHaveBeenCalled();
    expect(pushed.update).toHaveBeenCalled();
  });
});

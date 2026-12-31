import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  keepScreenOn,
  setKeepScreenOn,
  useWakeLock,
  wakeLockProblem,
} from "@/lib/wake-lock";

function fakeWakeLock() {
  const locks: Array<{ released: boolean; release: () => Promise<void> }> = [];
  const request = vi.fn(async () => {
    const lock = {
      released: false,
      release: vi.fn(async () => {
        lock.released = true;
      }),
    };
    locks.push(lock);
    return lock;
  });
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: { request },
  });
  return { request, locks };
}

const visible = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

afterEach(() => {
  localStorage.clear();
  delete (navigator as { wakeLock?: unknown }).wakeLock;
  visible("visible");
});

describe("keeping the screen on", () => {
  it("is off until this device asks", async () => {
    const { request } = fakeWakeLock();
    expect(keepScreenOn()).toBe(false);
    renderHook(() => useWakeLock(true));
    expect(request).not.toHaveBeenCalled();
    act(() => setKeepScreenOn(true));
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
  });

  it("holds it while a session is open and lets go after", async () => {
    const { request, locks } = fakeWakeLock();
    setKeepScreenOn(true);
    const hook = renderHook(({ open }) => useWakeLock(open), {
      initialProps: { open: false },
    });
    expect(request).not.toHaveBeenCalled();
    hook.rerender({ open: true });
    await waitFor(() => expect(locks).toHaveLength(1));
    hook.rerender({ open: false });
    await waitFor(() => expect(locks[0].released).toBe(true));
  });

  it("takes it again when the page is back", async () => {
    const { request, locks } = fakeWakeLock();
    setKeepScreenOn(true);
    const hook = renderHook(() => useWakeLock(true));
    await waitFor(() => expect(locks).toHaveLength(1));
    // The browser drops the lock on its own when the page hides.
    locks[0].released = true;
    act(() => visible("hidden"));
    expect(request).toHaveBeenCalledTimes(1);
    act(() => visible("visible"));
    await waitFor(() => expect(locks).toHaveLength(2));
    hook.unmount();
    await waitFor(() => expect(locks[1].released).toBe(true));
  });

  it("says why it can't", () => {
    Object.defineProperty(window, "isSecureContext", {
      configurable: true,
      value: false,
    });
    expect(wakeLockProblem()).toBe("insecure");
    Object.defineProperty(window, "isSecureContext", {
      configurable: true,
      value: true,
    });
    expect(wakeLockProblem()).toBe("unsupported");
    fakeWakeLock();
    expect(wakeLockProblem()).toBeNull();
  });
});
